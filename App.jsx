const { useState, useMemo, useEffect, useRef, useCallback } = React;

const INITIAL_PRODUCTS = [];
const PAYMENT_METHODS = ['Debit', 'Credit', 'E-Transfer', 'Cash'];

const LOGO_URL = "shop logo.png"; 

const RECEIPT_EMAIL_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbyIkj5eh09TW_iLAxZuqhJ_YsPaHfnWtHBuof0ADdD7YPvSHXAHpjn1nWopyEfYRbBXGg/exec";
const RECEIPT_EMAIL_SECRET = "TSV_RECEIPT_SECRET_2026";

function useDebounceEffect(effect, deps, delay = 500) {
  useEffect(() => {
    const handler = setTimeout(() => effect(), delay);
    return () => clearTimeout(handler);
  }, [...deps, delay]);
}

// Helper: Standard English Date Time
const formatEnglishDateTime = (dateObj) => {
  return dateObj.toLocaleString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
};

const getLocalDateString = (dateObj = new Date()) => {
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

// Electron-safe bridge helpers. Prefer preload APIs, fall back to legacy window.require, then browser download.
const getElectronAPI = () => (typeof window !== 'undefined' && window.electronAPI) ? window.electronAPI : null;

const getLegacyElectronModules = () => {
  if (typeof window === 'undefined' || !window.require) return null;
  try {
    return {
      fs: window.require('fs'),
      path: window.require('path'),
      os: window.require('os')
    };
  } catch (err) {
    console.error('Legacy Electron module access failed:', err);
    return null;
  }
};

function App() {
  // --- State Initialization ---
  const [products, setProducts] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_products');
      if (saved) return JSON.parse(saved).map(p => ({ ...p, inStock: Math.max(0, parseInt(p.inStock, 10) || 0) }));
    } catch (e) { console.error("Failed to parse products:", e); }
    return INITIAL_PRODUCTS;
  });

  const [quickItems, setQuickItems] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_quick_items');
      if (saved) return JSON.parse(saved).map(q => ({ ...q, applyTax: q.applyTax !== false }));
    } catch (e) { console.error("Failed to parse quick items:", e); }
    return [];
  });

  const [orders, setOrders] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_orders');
      if (saved) return JSON.parse(saved);
    } catch (e) { console.error("Failed to parse orders:", e); }
    return [];
  });

  const [autoPrint, setAutoPrint] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_auto_print');
      if (saved !== null) return JSON.parse(saved);
    } catch (e) {}
    return true; 
  });

  const [enableCashDrawer, setEnableCashDrawer] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_enable_cash_drawer');
      if (saved !== null) return JSON.parse(saved);
    } catch (e) {}
    return true; 
  });

  const [baseSavePath, setBaseSavePath] = useState(() => {
    return localStorage.getItem('pos_base_save_path') || '';
  });

  // --- Stock Adjustment / Damaged Goods State ---
  const [stockAdjustments, setStockAdjustments] = useState(() => {
    try {
      const saved = localStorage.getItem('pos_stock_adjustments');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [stockAdjustmentModal, setStockAdjustmentModal] = useState({
    isOpen: false, productId: '', qty: '', reason: 'Damaged', note: '', businessDate: getLocalDateString()
  });
  const [stockAdjustmentSearch, setStockAdjustmentSearch] = useState('');

  // --- Security PIN State ---
  const [pinCode, setPinCode] = useState(() => localStorage.getItem('pos_pin_code') || '0000');
  const [pinModal, setPinModal] = useState({ isOpen: false, action: null });
  const [pinInput, setPinInput] = useState('');
  const [changePinModal, setChangePinModal] = useState({ isOpen: false, newPin: '', confirmPin: '' });
  const [showSettingsModal, setShowSettingsModal] = useState(false); 

  // --- Refund Mode State ---
  const [isRefundMode, setIsRefundMode] = useState(false);
  const [showRefundPasswordModal, setShowRefundPasswordModal] = useState(false);
  const [refundPasswordInput, setRefundPasswordInput] = useState('');
  const [refundCart, setRefundCart] = useState([]);
  const [showRefundConfirmModal, setShowRefundConfirmModal] = useState(false);
  const [refundMethod, setRefundMethod] = useState('');
  const [refundTransactionRef, setRefundTransactionRef] = useState('');

  // --- Main Tabs & Filtering ---
  const [cart, setCart] = useState([]);
  const [activeCategory, setActiveCategory] = useState('Products'); 
  const [searchQuery, setSearchQuery] = useState('');
  
  const [orderSearchQuery, setOrderSearchQuery] = useState(''); 
  const [orderDateFilter, setOrderDateFilter] = useState(''); 
  const [activeOrderTab, setActiveOrderTab] = useState('regular'); 

  const [activeReportTab, setActiveReportTab] = useState('financial'); 
  const [reportDateFilter, setReportDateFilter] = useState('');
  
  // --- Pagination State ---
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersPerPage, setOrdersPerPage] = useState(10);
  const [reportsPage, setReportsPage] = useState(1);
  const [reportsPerPage, setReportsPerPage] = useState(5);

  // --- Email & Modals State ---
  const [emailModal, setEmailModal] = useState({ isOpen: false, type: null, payload: null, emailInput: '' });
  const [newQuickItemModal, setNewQuickItemModal] = useState({ isOpen: false, name: '', price: '', applyTax: true });
  const [autoBackupsList, setAutoBackupsList] = useState([]);

  // --- Undo Delete State ---
  const [lastDeletedProduct, setLastDeletedProduct] = useState(null);

  // Modals & Checkout State
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState('select-method'); 
  const [selectedMethod, setSelectedMethod] = useState(''); 
  const [amountReceived, setAmountReceived] = useState(''); 
  const [transactionRef, setTransactionRef] = useState('');
  const [isBackdated, setIsBackdated] = useState(false); 
  const [customDateTime, setCustomDateTime] = useState(''); 
  const [isProcessingCheckout, setIsProcessingCheckout] = useState(false);
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  
  const [editModal, setEditModal] = useState({ isOpen: false, product: null, draft: {} });
  const [editRefModal, setEditRefModal] = useState({ isOpen: false, orderId: null, refInput: '' });
  
  const [unknownBarcode, setUnknownBarcode] = useState(null);
  const [newProductModal, setNewProductModal] = useState({ isOpen: false, code: '', name: '', spec: '', price: '', cost: '', inStock: '' });

  const [checkoutTotal, setCheckoutTotal] = useState(0);
  const [notification, setNotification] = useState('');
  const [openMenuId, setOpenMenuId] = useState(null);
  const [printData, setPrintData] = useState(null); 
  const [showOrderCost, setShowOrderCost] = useState(false);
  
  // Discount & Tax State
  const [applyTax, setApplyTax] = useState(true); 
  const [cartDiscountPercent, setCartDiscountPercent] = useState(0); 
  const [cartDiscountFixedAmount, setCartDiscountFixedAmount] = useState(0); 
  const [customDiscountInput, setCustomDiscountInput] = useState(''); 
  const [customPercentInput, setCustomPercentInput] = useState('');

  // --- Custom Dialog State ---
  const [dialog, setDialog] = useState({
    isOpen: false,
    type: 'alert',
    title: '',
    message: '',
    defaultValue: '',
    confirmText: 'OK',
    cancelText: 'Cancel',
    onConfirm: null,
    onCancel: null
  });

  const productsRef = useRef(products);
  const unknownBarcodeRef = useRef(unknownBarcode);
  const newProductModalRef = useRef(newProductModal);
  const pinModalRef = useRef(pinModal);
  const changePinModalRef = useRef(changePinModal);
  const isRefundModeRef = useRef(isRefundMode);
  const lastDeletedProductRef = useRef(lastDeletedProduct);
  const handleExportCSVRef = useRef(null);
  const isProcessingCheckoutRef = useRef(false);
  const isProcessingRefundRef = useRef(false);
  
  // --- Auto-reset pagination ---
  useEffect(() => setOrdersPage(1), [activeOrderTab, orderSearchQuery, orderDateFilter]);
  useEffect(() => setReportsPage(1), [activeReportTab, reportDateFilter]);

  // --- Persistence ---
  useEffect(() => { productsRef.current = products; }, [products]);
  useDebounceEffect(() => localStorage.setItem('pos_products', JSON.stringify(products)), [products]);
  useDebounceEffect(() => localStorage.setItem('pos_quick_items', JSON.stringify(quickItems)), [quickItems]);
  useDebounceEffect(() => localStorage.setItem('pos_orders', JSON.stringify(orders)), [orders]);
  useDebounceEffect(() => localStorage.setItem('pos_stock_adjustments', JSON.stringify(stockAdjustments)), [stockAdjustments]);
  useEffect(() => localStorage.setItem('pos_auto_print', JSON.stringify(autoPrint)), [autoPrint]);
  useEffect(() => localStorage.setItem('pos_enable_cash_drawer', JSON.stringify(enableCashDrawer)), [enableCashDrawer]);
  useEffect(() => localStorage.setItem('pos_pin_code', pinCode), [pinCode]);
  useEffect(() => localStorage.setItem('pos_base_save_path', baseSavePath), [baseSavePath]);

  useEffect(() => { isRefundModeRef.current = isRefundMode; }, [isRefundMode]);
  useEffect(() => { lastDeletedProductRef.current = lastDeletedProduct; }, [lastDeletedProduct]);

  // --- Auto Backup System ---
  useDebounceEffect(() => {
      if (products.length > 0 || orders.length > 0 || quickItems.length > 0 || stockAdjustments.length > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const backupKey = `pos_autobackup_${today}`;
        const backupData = {
          products, orders, quickItems, stockAdjustments,
          settings: { autoPrint, pinCode, enableCashDrawer },
          timestamp: new Date().toISOString()
        };
        const jsonString = JSON.stringify(backupData);

        // 1. LocalStorage Management (Available anywhere)
        localStorage.setItem(backupKey, jsonString);
        const keys = Object.keys(localStorage)
          .filter(k => k.startsWith('pos_autobackup_'))
          .sort();
        if (keys.length > 7) {
          for (let i = 0; i < keys.length - 7; i++) {
            localStorage.removeItem(keys[i]);
          }
        }

        // 2. FileSystem Backup (Electron mode only). Prefer preload API, fall back to legacy window.require.
        const autoBackupFileName = `AutoBackup_${today}.json`;
        const electronAPI = getElectronAPI();
        if (electronAPI && typeof electronAPI.saveFile === 'function') {
           try {
               electronAPI.saveFile({ fileName: autoBackupFileName, content: jsonString, isBuffer: false, subDir: 'Backups/AutoBackups', baseSavePath });
           } catch (err) {
               console.error("Auto backup electronAPI Error", err);
           }
        } else {
           const legacy = getLegacyElectronModules();
           if (legacy) {
              try {
                  const { fs, path, os } = legacy;
                  const defaultBaseDir = path.join(os.homedir(), 'Documents', 'TSV_POS_System');
                  const baseDir = baseSavePath.trim() !== '' ? baseSavePath.trim() : defaultBaseDir;
                  const targetDir = path.join(baseDir, 'Backups', 'AutoBackups');

                  if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
                  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

                  const filePath = path.join(targetDir, autoBackupFileName);
                  fs.writeFileSync(filePath, jsonString, 'utf8');

                  const files = fs.readdirSync(targetDir)
                      .filter(f => f.startsWith('AutoBackup_') && f.endsWith('.json'))
                      .sort();
                  if (files.length > 7) {
                      for (let i = 0; i < files.length - 7; i++) {
                          fs.unlinkSync(path.join(targetDir, files[i]));
                      }
                  }
              } catch (err) {
                  console.error("Auto backup FS Error", err);
              }
           }
        }
      }
  }, [products, orders, quickItems, stockAdjustments, autoPrint, pinCode, enableCashDrawer, baseSavePath], 3000);

  useEffect(() => {
      if (showSettingsModal) {
          const entries = [];
          const seenDates = new Set();

          Object.keys(localStorage)
            .filter(k => k.startsWith('pos_autobackup_'))
            .sort()
            .reverse()
            .forEach(key => {
                const date = key.replace('pos_autobackup_', '');
                seenDates.add(date);
                entries.push({ key, date, source: 'localStorage', label: date });
            });

          const legacy = getLegacyElectronModules();
          if (legacy) {
              try {
                  const { fs, path, os } = legacy;
                  const defaultBaseDir = path.join(os.homedir(), 'Documents', 'TSV_POS_System');
                  const baseDir = baseSavePath.trim() !== '' ? baseSavePath.trim() : defaultBaseDir;
                  const targetDir = path.join(baseDir, 'Backups', 'AutoBackups');
                  if (fs.existsSync(targetDir)) {
                      fs.readdirSync(targetDir)
                        .filter(f => f.startsWith('AutoBackup_') && f.endsWith('.json'))
                        .sort()
                        .reverse()
                        .forEach(fileName => {
                            const date = fileName.replace('AutoBackup_', '').replace('.json', '');
                            if (!seenDates.has(date)) {
                                entries.push({ key: path.join(targetDir, fileName), date, source: 'file', fileName, label: `${date} · file` });
                            }
                        });
                  }
              } catch (err) {
                  console.error('Auto backup list FS Error', err);
              }
          }

          setAutoBackupsList(entries.slice(0, 7));

          const electronAPI = getElectronAPI();
          if (electronAPI && typeof electronAPI.listAutoBackups === 'function') {
              try {
                  const result = electronAPI.listAutoBackups({ subDir: 'Backups/AutoBackups', baseSavePath });
                  if (result && typeof result.then === 'function') {
                      result.then(files => {
                          if (!Array.isArray(files)) return;
                          const merged = [...entries];
                          const mergedDates = new Set(seenDates);
                          files
                            .filter(f => String(f.fileName || f).startsWith('AutoBackup_') && String(f.fileName || f).endsWith('.json'))
                            .sort((a, b) => String(b.fileName || b).localeCompare(String(a.fileName || a)))
                            .forEach(file => {
                                const fileName = String(file.fileName || file);
                                const date = fileName.replace('AutoBackup_', '').replace('.json', '');
                                if (!mergedDates.has(date)) {
                                    mergedDates.add(date);
                                    merged.push({ key: file.path || fileName, date, source: 'electronAPI', fileName, label: `${date} · file` });
                                }
                            });
                          setAutoBackupsList(merged.slice(0, 7));
                      }).catch(err => console.error('Auto backup list electronAPI Error', err));
                  }
              } catch (err) {
                  console.error('Auto backup list electronAPI Error', err);
              }
          }
      }
  }, [showSettingsModal, baseSavePath]);

  // Fullscreen monitoring
  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // BeforeUnload safety lock
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (cart.length > 0 || refundCart.length > 0 || isFullscreen) {
        e.preventDefault();
        e.returnValue = ''; 
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [cart.length, refundCart.length, isFullscreen]);

  useEffect(() => {
    unknownBarcodeRef.current = unknownBarcode;
    newProductModalRef.current = newProductModal;
  }, [unknownBarcode, newProductModal]);

  useEffect(() => {
    pinModalRef.current = pinModal;
    changePinModalRef.current = changePinModal;
  }, [pinModal, changePinModal]);

  // --- Custom Dialog Helpers ---
  const closeDialog = useCallback(() => setDialog(prev => ({ ...prev, isOpen: false })), []);

  const showAlert = useCallback((title, message) => {
    setDialog({ isOpen: true, type: 'alert', title, message, confirmText: 'OK', onConfirm: closeDialog, onCancel: closeDialog });
  }, [closeDialog]);

  const showConfirm = useCallback((title, message, onConfirm, onCancel = closeDialog, confirmText = 'Confirm', cancelText = 'Cancel') => {
    setDialog({ isOpen: true, type: 'confirm', title, message, onConfirm: () => { onConfirm(); closeDialog(); }, onCancel: () => { onCancel(); closeDialog(); }, confirmText, cancelText });
  }, [closeDialog]);

  const showPrompt = useCallback((title, message, defaultValue, onConfirm, onCancel = closeDialog, confirmText = 'Submit', cancelText = 'Cancel') => {
    setDialog({ isOpen: true, type: 'prompt', title, message, defaultValue, onConfirm: (val) => { onConfirm(val); closeDialog(); }, onCancel: () => { onCancel(); closeDialog(); }, confirmText, cancelText });
  }, [closeDialog]);

  useEffect(() => {
    if (dialog.isOpen && dialog.type === 'prompt') {
      setTimeout(() => {
        const el = document.getElementById('dialog-prompt-input');
        if (el) {
          el.focus();
          el.select();
        }
      }, 50);
    }
  }, [dialog.isOpen, dialog.type]);

  const showNotification = useCallback((msg) => {
    setNotification(msg);
    setTimeout(() => setNotification(''), 4000);
  }, []);

  const saveFile = useCallback((fileName, contentOrBuffer, isBuffer = false, subDir = 'Backups') => {
    const electronAPI = getElectronAPI();

    if (electronAPI && typeof electronAPI.saveFile === 'function') {
        try {
            const payload = { fileName, content: contentOrBuffer, isBuffer, subDir, baseSavePath };
            const result = electronAPI.saveFile(payload);
            if (result && typeof result.then === 'function') {
                result
                  .then(() => showNotification(`📁 Saved locally to: ${subDir}/${fileName}`))
                  .catch(err => {
                      console.error("Electron API saveFile Error", err);
                      showAlert("File Save Error", "Failed to auto-save file:\n" + (err?.message || err));
                  });
            } else {
                showNotification(`📁 Saved locally to: ${subDir}/${fileName}`);
            }
            return true;
        } catch (err) {
            console.error("Electron API saveFile Error", err);
            showAlert("File Save Error", "Failed to auto-save file:\n" + (err?.message || err));
        }
    }

    const legacy = getLegacyElectronModules();
    if (legacy) {
        try {
            const { fs, path, os } = legacy;
            const defaultBaseDir = path.join(os.homedir(), 'Documents', 'TSV_POS_System');
            const baseDir = baseSavePath.trim() !== '' ? baseSavePath.trim() : defaultBaseDir;
            const targetDir = path.join(baseDir, subDir);
            
            if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
            if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
            
            const filePath = path.join(targetDir, fileName);
            
            if (isBuffer) {
                fs.writeFileSync(filePath, new Uint8Array(contentOrBuffer));
            } else {
                fs.writeFileSync(filePath, contentOrBuffer, 'utf8');
            }
            showNotification(`📁 Saved locally to: ${subDir}/${fileName}`);
            return true;
        } catch (err) {
            console.error("FS Error", err);
            showAlert("File Save Error", "Failed to auto-save file (Permission denied or invalid path):\n" + err.message);
        }
    }
    
    try {
        const blob = isBuffer ? new Blob([contentOrBuffer]) : new Blob([contentOrBuffer], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);
        showNotification(`✅ Downloaded successfully: ${fileName}`);
    } catch(e) {
        console.error("Download Error", e);
        showAlert("Download Error", "Failed to download file.");
    }
    return false;
  }, [baseSavePath, showNotification, showAlert]);

  const chooseBaseSavePath = useCallback(async () => {
    const electronAPI = getElectronAPI();
    if (!electronAPI) {
      showAlert("Desktop Only", "The Choose Location button works in the Electron desktop app. In browser mode, you can still type a folder path manually for testing.");
      return;
    }

    const picker = electronAPI.chooseBackupFolder || electronAPI.chooseDirectory || electronAPI.selectDirectory || electronAPI.selectBackupLocation;
    if (typeof picker !== 'function') {
      showAlert("Preload API Missing", "Please expose a folder picker in preload.js, for example: window.electronAPI.chooseBackupFolder().");
      return;
    }

    try {
      const result = await picker();
      const selectedPath = typeof result === 'string' ? result : (result?.path || result?.filePath || result?.folderPath || result?.baseSavePath || '');
      if (selectedPath) {
        setBaseSavePath(selectedPath);
        showNotification("✅ Backup location updated.");
      }
    } catch (err) {
      console.error('Choose backup location failed:', err);
      showAlert("Choose Location Error", "Failed to choose backup location:\n" + (err?.message || err));
    }
  }, [showAlert, showNotification]);

  const displayBaseSavePath = useMemo(() => {
    const trimmed = String(baseSavePath || '').trim();
    return trimmed || 'Default: Documents/TSV_POS_System';
  }, [baseSavePath]);

  const getDisplaySavePath = useCallback((subDir) => {
    const trimmed = String(baseSavePath || '').trim();
    const base = trimmed || 'Default: Documents/TSV_POS_System';
    const separator = base.includes('\\') ? '\\' : '/';
    return `${base}${separator}${String(subDir || '').replace(/[\\/]+/g, separator)}`;
  }, [baseSavePath]);

  const manualSaveLocations = useMemo(() => ([
    { label: 'Sales Receipt PDF', path: getDisplaySavePath('Receipts') },
    { label: 'Refund Receipt PDF', path: getDisplaySavePath('Receipts') },
    { label: 'Financial Summary PDF', path: getDisplaySavePath('Reports') },
    { label: 'Product Sales Report PDF', path: getDisplaySavePath('Reports') },
    { label: 'Inventory CSV Export', path: getDisplaySavePath('Backups') },
    { label: 'Manual System Backup JSON', path: getDisplaySavePath('Backups') },
    { label: 'Auto Backup JSON', path: getDisplaySavePath('Backups/AutoBackups') }
  ]), [getDisplaySavePath]);

  const normalizeCode = useCallback((code) => String(code || '').trim().toLowerCase().replace(/\s+/g, ''), []);

  const escapeCSV = useCallback((str) => {
      if (str === null || str === undefined) return '""';
      return `"${String(str).replace(/"/g, '""')}"`;
  }, []);

  const barcodeExists = useCallback((code, excludeProductId = null) => {
    const normalized = normalizeCode(code);
    if (!normalized) return false;
    return products.some(p => normalizeCode(p.code) === normalized && String(p.id) !== String(excludeProductId));
  }, [products, normalizeCode]);

  const getBusinessDate = useCallback((o) => {
    if (o.businessDate) return o.businessDate;
    if (o.createdAt) return o.createdAt.split('T')[0];
    return 'Unknown Date';
  }, []);

  const getCashShortcuts = useCallback((total) => {
    if (total <= 0) return [];
    const shortcuts = new Set([total]);
    const ceil5 = Math.ceil(total / 5) * 5;
    const ceil10 = Math.ceil(total / 10) * 10;
    const ceil20 = Math.ceil(total / 20) * 20;
    
    if (ceil5 > total) shortcuts.add(ceil5);
    if (ceil10 > ceil5) shortcuts.add(ceil10);
    if (ceil20 > ceil10) shortcuts.add(ceil20);
    if (50 > total && 50 > ceil20) shortcuts.add(50);
    if (100 > total && 100 > ceil20) shortcuts.add(100);
    
    return Array.from(shortcuts).sort((a,b) => a-b).slice(0, 5); 
  }, []);

  const openCashDrawer = useCallback((force = false) => {
    if (!force && !enableCashDrawer) return;

    showNotification("🗄️ Opening Cash Drawer...");
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    document.body.appendChild(iframe);
    iframe.contentWindow.document.write('<html><head><title>Open Drawer</title></head><body>.</body></html>');
    iframe.contentWindow.document.close();
    iframe.contentWindow.focus();
    try {
      iframe.contentWindow.print();
    } catch (e) {
      console.error("Cash drawer print trigger failed", e);
    }
    setTimeout(() => {
      if (document.body.contains(iframe)) {
        document.body.removeChild(iframe);
      }
    }, 2000);
  }, [enableCashDrawer, showNotification]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(err => {
        showAlert("Fullscreen Error", `Failed to switch to fullscreen: ${err.message}`);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  }, [showAlert]);

  const closeAllModals = useCallback(() => {
    isProcessingCheckoutRef.current = false;
    isProcessingRefundRef.current = false;
    setIsProcessingCheckout(false);
    setIsProcessingRefund(false);
    setShowCheckoutModal(false);
    setPinModal({ isOpen: false, action: null });
    setChangePinModal({ isOpen: false, newPin: '', confirmPin: '' });
    setNewProductModal(prev => ({...prev, isOpen: false}));
    setNewQuickItemModal({ isOpen: false, name: '', price: '', applyTax: true });
    setEditModal({ isOpen: false, product: null, draft: {} });
    setUnknownBarcode(null);
    setOpenMenuId(null);
    setShowRefundPasswordModal(false);
    setShowRefundConfirmModal(false);
    setEditRefModal({ isOpen: false, orderId: null, refInput: '' });
    setStockAdjustmentModal({ isOpen: false, productId: '', qty: '', reason: 'Damaged', note: '', businessDate: getLocalDateString() });
    setStockAdjustmentSearch('');
    setEmailModal({ isOpen: false, type: null, payload: null, emailInput: '' }); 
    setShowSettingsModal(false); 
  }, []);

  const addToRefundCart = useCallback((product) => {
    setRefundCart(prev => {
      const existingItem = prev.find(i => String(i.id) === String(product.id));
      showNotification(`🔙 Added to Refund: ${product.name}`);
      
      if (existingItem) {
        return prev.map(i => String(i.id) === String(product.id) ? { ...i, refundQty: i.refundQty + 1 } : i);
      }
      return [...prev, { 
        ...product, 
        refundQty: 1, 
        originalPrice: product.price, 
        refundAmount: product.price, 
        applyTax: true 
      }];
    });
  }, [showNotification]);

  const addToCart = useCallback((product) => {
    setCart(prev => {
      const existingItem = prev.find(i => String(i.id) === String(product.id));
      const currentCartQty = existingItem ? existingItem.qty : 0;

      if (!product.isQuickItem && currentCartQty >= product.inStock) {
        showNotification(`⚠️ Not enough stock: ${product.name}`);
        return prev;
      }

      showNotification(`🛒 Added: ${product.name}`);
      if (existingItem) {
        return prev.map(i => String(i.id) === String(product.id) ? { ...i, qty: i.qty + 1 } : i);
      }
      return [...prev, { ...product, qty: 1 }];
    });
  }, [showNotification]);

  const requirePin = useCallback((action) => {
    setPinModal({ isOpen: true, action });
    setPinInput('');
  }, []);

  const executeSecureAction = useCallback((action) => {
     switch(action) {
       case 'settings': setShowSettingsModal(true); break; 
       case 'import_csv': document.getElementById('csvUpload').click(); break;
       case 'export_csv':
         if (handleExportCSVRef.current) handleExportCSVRef.current();
         else showNotification("⚠️ Export is not ready yet. Please try again.");
         break;
       case 'open_drawer': openCashDrawer(true); break;
       default: break;
     }
  }, [openCashDrawer, showNotification]);

  const submitPin = useCallback(() => {
    if (pinInput === pinCode) {
       const action = pinModal.action;
       setPinModal({ isOpen: false, action: null });
       setPinInput('');
       executeSecureAction(action);
    } else {
       showNotification("❌ Incorrect PIN");
    }
  }, [pinInput, pinCode, pinModal.action, executeSecureAction, showNotification]);

  const saveNewPin = useCallback(() => {
    if (changePinModal.newPin.length < 4) return showNotification("⚠️ PIN must be at least 4 digits");
    if (changePinModal.newPin !== changePinModal.confirmPin) return showNotification("⚠️ New PINs do not match");
    setPinCode(changePinModal.newPin);
    setChangePinModal({ isOpen: false, newPin: '', confirmPin: '' });
    showNotification("✅ Security PIN updated successfully!");
  }, [changePinModal, showNotification]);

  useEffect(() => {
    let buffer = '';
    let timeout;
    const handleKeyDown = (e) => {
      if (e.key === 'F5' || (e.ctrlKey && e.key === 'r') || (e.metaKey && e.key === 'r')) {
        e.preventDefault();
        showNotification("⚠️ Refresh is disabled to prevent data loss.");
        return;
      }

      if (e.key === 'Escape') {
        closeAllModals();
        return;
      }

      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
         return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (lastDeletedProductRef.current) {
           e.preventDefault();
           setProducts(prev => {
               if (prev.find(p => p.id === lastDeletedProductRef.current.id)) return prev;
               return [...prev, lastDeletedProductRef.current];
           });
           showNotification(`♻️ Restored product: ${lastDeletedProductRef.current.name}`);
           setLastDeletedProduct(null); 
        }
        return;
      }

      if (unknownBarcodeRef.current !== null || newProductModalRef.current.isOpen || pinModalRef.current.isOpen || changePinModalRef.current.isOpen || showRefundPasswordModal || showSettingsModal || dialog.isOpen) return;

      if (e.key === 'Enter') {
        if (buffer.length > 2) { 
          e.preventDefault();
          const scannedCode = buffer.trim();
          const normalizedScannedCode = normalizeCode(scannedCode);
          const product = productsRef.current.find(p => normalizeCode(p.code) === normalizedScannedCode);
          
          if (product) {
            if (isRefundModeRef.current) {
              addToRefundCart(product);
            } else {
              addToCart(product);
            }
          } else {
            setUnknownBarcode(scannedCode);
          }
        }
        buffer = '';
        return;
      }
      if (e.key.length === 1) {
        buffer += e.key;
        clearTimeout(timeout);
        timeout = setTimeout(() => { buffer = ''; }, 60); 
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearTimeout(timeout);
    };
  }, [closeAllModals, showRefundPasswordModal, addToRefundCart, addToCart, showSettingsModal, dialog.isOpen, showNotification, normalizeCode]);

  const requestRefundPassword = useCallback(() => {
    setRefundPasswordInput('');
    setShowRefundPasswordModal(true);
  }, []);

  const submitRefundPassword = useCallback(() => {
    if (refundPasswordInput === pinCode) {
      setShowRefundPasswordModal(false);
      setIsRefundMode(true);
      setRefundPasswordInput('');
      showNotification("🔓 Entered Refund Mode");
    } else {
      showNotification("❌ Incorrect Admin PIN.");
      setShowRefundPasswordModal(false);
    }
  }, [refundPasswordInput, pinCode, showNotification]);

  const exitRefundMode = useCallback(() => {
    if (refundCart.length > 0) {
      showConfirm("Exit Refund Mode", "You have items in the refund cart. Exiting will clear them. Continue?", () => {
        setRefundCart([]);
        setIsRefundMode(false);
        showNotification("➡️ Returned to Normal Sale Mode");
      });
      return;
    }
    setRefundCart([]);
    setIsRefundMode(false);
    showNotification("➡️ Returned to Normal Sale Mode");
  }, [refundCart.length, showConfirm, showNotification]);

  const updateRefundItemQuantity = useCallback((productId, delta, exactQty = null) => {
    setRefundCart(prev => {
      return prev.map(item => {
        if (String(item.id) === String(productId)) {
          let newQty = exactQty !== null ? exactQty : item.refundQty + delta;
          if (newQty < 1) return null; 
          return { ...item, refundQty: newQty };
        }
        return item;
      }).filter(Boolean);
    });
  }, []);

  const updateRefundItemAmount = useCallback((productId, newAmount) => {
    const amt = Math.max(0, parseFloat(newAmount) || 0);
    setRefundCart(prev => prev.map(item => String(item.id) === String(productId) ? { ...item, refundAmount: amt } : item));
  }, []);

  const toggleRefundItemTax = useCallback((productId) => {
    setRefundCart(prev => prev.map(item => String(item.id) === String(productId) ? { ...item, applyTax: !item.applyTax } : item));
  }, []);

  const removeRefundItem = useCallback((productId) => {
    setRefundCart(prev => prev.filter(item => String(item.id) !== String(productId)));
  }, []);

  const clearRefundCart = useCallback(() => {
    setRefundCart([]);
  }, []);

  const generateRefundReceiptNo = useCallback((targetDate = new Date()) => {
    const yyyy = targetDate.getFullYear().toString();
    const mm = (targetDate.getMonth() + 1).toString().padStart(2, '0');
    const prefix = yyyy + mm; 
    
    const refundOrders = orders.filter(o => o.type === 'refund' && o.id.startsWith(prefix));
    let maxSeq = 0;
    refundOrders.forEach(o => {
        const seqStr = o.id.substring(6, o.id.length - 1); 
        const seq = parseInt(seqStr, 10);
        if (!isNaN(seq) && seq > maxSeq) {
            maxSeq = seq;
        }
    });
    const nextSeq = maxSeq + 1;
    return `${prefix}${nextSeq.toString().padStart(4, '0')}R`;
  }, [orders]);

  const { refundSubtotal, refundTaxAmount, refundTotal } = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    refundCart.forEach(item => {
        const itemTotal = item.refundAmount * item.refundQty;
        subtotal += itemTotal;
        if (item.applyTax) {
            tax += itemTotal * 0.13;
        }
    });
    return {
        refundSubtotal: subtotal,
        refundTaxAmount: tax,
        refundTotal: subtotal + tax
    };
  }, [refundCart]);

  const displayedRefundTotal = useMemo(() => {
     if (refundMethod === 'Cash') return Math.round(refundTotal * 20) / 20;
     return refundTotal;
  }, [refundTotal, refundMethod]);
  
  const displayedRefundRounding = useMemo(() => {
     return Math.round((displayedRefundTotal - refundTotal) * 100) / 100;
  }, [displayedRefundTotal, refundTotal]);

  const autoSaveReceiptPDF = useCallback((type, data) => {
    const canAutoSavePDF = getElectronAPI() || getLegacyElectronModules();
    if (!canAutoSavePDF) return false;

    setPrintData({ type, data });
    setTimeout(() => {
      const printElement = document.getElementById('print-area');
      if (!printElement) return;

      try {
        const fileName = type.includes('receipt')
          ? `${type === 'refund-receipt' ? 'RefundReceipt' : 'Receipt'}_${data.id}.pdf`
          : `Report_${new Date().toISOString().slice(0, 10)}_${Date.now()}.pdf`;
        const subDir = type.includes('receipt') ? 'Receipts' : 'Reports';

        printElement.classList.remove('hidden');
        if (typeof html2pdf !== 'undefined') {
          const opt = {
            margin: 2,
            filename: fileName,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2 },
            jsPDF: { unit: 'mm', format: type.includes('receipt') ? [80, 200] : 'a4', orientation: 'portrait' }
          };
          html2pdf().set(opt).from(printElement).output('arraybuffer')
            .then((pdfBuffer) => saveFile(fileName, pdfBuffer, true, subDir))
            .catch(err => showAlert('PDF Auto-Save Error', err?.message || String(err)))
            .finally(() => printElement.classList.add('hidden'));
        } else {
          printElement.classList.add('hidden');
          showAlert('System Warning', 'html2pdf library not found, receipt PDF could not be auto-saved.');
        }
      } catch (err) {
        if (printElement) printElement.classList.add('hidden');
        showAlert('Auto-Save Error', 'Critical error occurred during receipt auto-save:\n' + (err?.message || err));
      }
    }, 800);
    return true;
  }, [saveFile, showAlert]);

  const handleDownloadPDF = useCallback((type, data) => {
    setPrintData({ type, data });
    setTimeout(() => {
      const printElement = document.getElementById('print-area');
      if (!printElement) return;

      try {
        const reportLabel = type === 'sales-report' ? 'ProductSalesReport' : 'FinancialSummaryReport';
        const datePart = Array.isArray(data) && data.length === 1 && data[0]?.[0] ? data[0][0] : getLocalDateString();
        const fileName = `${reportLabel}_${datePart}.pdf`;

        printElement.classList.remove('hidden');
        if (typeof html2pdf !== 'undefined') {
          const opt = {
            margin: 2,
            filename: fileName,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2 },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
          };
          html2pdf().set(opt).from(printElement).output('arraybuffer')
            .then((pdfBuffer) => saveFile(fileName, pdfBuffer, true, 'Reports'))
            .catch(err => showAlert('PDF Download Error', err?.message || String(err)))
            .finally(() => printElement.classList.add('hidden'));
        } else {
          printElement.classList.add('hidden');
          showAlert('System Warning', 'html2pdf library not found, PDF could not be downloaded.');
        }
      } catch (err) {
        if (printElement) printElement.classList.add('hidden');
        showAlert('PDF Download Error', err?.message || String(err));
      }
    }, 800);
  }, [saveFile, showAlert]);

  const maybeAutoPrintReceipt = useCallback((type, data) => {
    if (!autoPrint) return;
    setPrintData({ type, data });
    setTimeout(() => {
      window.print();
    }, 350);
  }, [autoPrint]);

  const processRefund = useCallback(() => {
    if (isProcessingRefundRef.current) return;
    isProcessingRefundRef.current = true;
    setIsProcessingRefund(true);

    const releaseRefundLock = () => {
      isProcessingRefundRef.current = false;
      setIsProcessingRefund(false);
    };

    if (refundCart.length === 0) { releaseRefundLock(); return showNotification("⚠️ Refund cart is empty."); }
    if (!refundMethod) { releaseRefundLock(); return showNotification("⚠️ Please select a refund method."); }
    
    if (refundMethod !== 'Cash' && !refundTransactionRef.trim()) {
        releaseRefundLock();
        return showNotification("⚠️ Please enter Transaction Ref No.");
    }

    const targetDate = new Date();
    const yy = targetDate.getFullYear();
    const mm = String(targetDate.getMonth() + 1).padStart(2, '0');
    const dd = String(targetDate.getDate()).padStart(2, '0');
    const businessDate = `${yy}-${mm}-${dd}`;

    const orderId = generateRefundReceiptNo(targetDate);
    const orderTotalCost = refundCart.reduce((sum, item) => sum + ((item.cost || 0) * item.refundQty), 0);

    let actualRefundTotal = refundTotal;
    let refundRoundingDiff = 0;

    if (refundMethod === 'Cash') {
        actualRefundTotal = Math.round(refundTotal * 20) / 20;
        refundRoundingDiff = Math.round((actualRefundTotal - refundTotal) * 100) / 100;
        openCashDrawer(false); 
    }

    const newRefundOrder = {
      id: orderId, 
      type: 'refund',
      timestamp: formatEnglishDateTime(targetDate), 
      createdAt: targetDate.toISOString(), 
      businessDate,
      items: refundCart.map(item => ({
          id: item.id, code: item.code, name: item.name, spec: item.spec,
          qty: item.refundQty, originalPrice: item.originalPrice,
          price: item.refundAmount, applyTax: item.applyTax,
          cost: item.cost, isQuickItem: item.isQuickItem || false
      })), 
      subtotal: refundSubtotal, discount: 0, comboDiscount: 0,
      tax: refundTaxAmount, total: actualRefundTotal, rounding: refundRoundingDiff,
      amountTendered: 0, totalCost: orderTotalCost, paymentMethod: refundMethod, 
      transactionRef: refundTransactionRef, isCancelled: false, isBackdated: false 
    };
    
    setProducts(prev => prev.map(p => {
      const refundedItem = refundCart.find(item => String(item.id) === String(p.id));
      return (refundedItem && !refundedItem.isQuickItem) ? { ...p, inStock: p.inStock + refundedItem.refundQty } : p;
    }));

    setOrders(prev => [newRefundOrder, ...prev]);

    autoSaveReceiptPDF('refund-receipt', newRefundOrder);
    maybeAutoPrintReceipt('refund-receipt', newRefundOrder);

    setShowRefundConfirmModal(false);
    clearRefundCart();
    setRefundMethod('');
    setRefundTransactionRef('');
    setIsRefundMode(false); 
    
    showNotification(`✅ Refund Processed: #${orderId} via ${refundMethod}`);
    releaseRefundLock();
  }, [refundCart, refundMethod, refundTransactionRef, generateRefundReceiptNo, refundTotal, refundSubtotal, refundTaxAmount, autoSaveReceiptPDF, maybeAutoPrintReceipt, openCashDrawer, showNotification, clearRefundCart]);

  const { cartSubtotal, comboDiscountAmount, cartDiscountAmount, taxAmount, cartFinalTotal } = useMemo(() => {
    const subtotal = cart.reduce((a, b) => a + (b.price * b.qty), 0);
    
    let totalComboDisc = 0;
    const cartMap = {};
    
    cart.forEach(item => { 
        if(item.isQuickItem) return;
        const norm = normalizeCode(item.code);
        cartMap[norm] = (cartMap[norm] || 0) + item.qty; 
    });
    const processedBundles = new Set();

    cart.forEach(item => {
      if (!item.isQuickItem && item.bundleWith && item.bundleDiscount > 0) {
        const normCode = normalizeCode(item.code);
        const partnerCode = normalizeCode(item.bundleWith);
        const bundleKey = [normCode, partnerCode].sort().join('-');
        if (cartMap[partnerCode] && !processedBundles.has(bundleKey)) {
          const sets = Math.min(item.qty, cartMap[partnerCode]);
          totalComboDisc += sets * item.bundleDiscount;
          processedBundles.add(bundleKey);
        }
      }
    });

    const afterCombo = subtotal - totalComboDisc;
    let disc = cartDiscountPercent > 0 ? afterCombo * (cartDiscountPercent / 100) : Math.min(cartDiscountFixedAmount, afterCombo);
    
    const preTax = afterCombo - disc;
    const taxableSubtotal = cart.reduce((sum, item) => sum + (item.applyTax === false ? 0 : item.price * item.qty), 0);
    const taxableRatio = subtotal > 0 ? taxableSubtotal / subtotal : 0;
    const taxablePreTax = Math.max(0, taxableSubtotal - ((totalComboDisc + disc) * taxableRatio));
    const tax = applyTax ? taxablePreTax * 0.13 : 0;
    
    return { 
      cartSubtotal: subtotal, 
      comboDiscountAmount: totalComboDisc,
      cartDiscountAmount: disc, 
      taxAmount: tax, 
      cartFinalTotal: preTax + tax 
    };
  }, [cart, cartDiscountPercent, cartDiscountFixedAmount, applyTax, normalizeCode]);

  const dailyStats = useMemo(() => {
    const stats = {};
    orders.forEach(o => {
      const date = getBusinessDate(o);
      
      if (!stats[date]) {
        stats[date] = { 
          subtotal: 0, discount: 0, tax: 0, total: 0, cost: 0, count: 0, voids: 0, rounding: 0,
          taxableSales: 0, nonTaxableSales: 0, grossWithTax: 0, refundTotal: 0, refundTax: 0,
          stockLossCost: 0, stockAdjustments: [],
          payments: { 'Debit': 0, 'Credit': 0, 'E-Transfer': 0, 'Cash': 0 },
          dailyOrders: [], productsSold: {} 
        };
      }
      
      stats[date].dailyOrders.push(o);

      const orderItemSubtotal = (o.items || []).reduce((sum, item) => sum + ((Number(item.price) || 0) * (Number(item.qty) || 0)), 0);
      const orderDiscountTotal = (Number(o.discount) || 0) + (Number(o.comboDiscount) || 0);
      const rawTaxableItemSubtotal = (o.items || []).reduce((sum, item) => item.applyTax === false ? sum : sum + ((Number(item.price) || 0) * (Number(item.qty) || 0)), 0);
      const hasExplicitNonTaxableItems = (o.items || []).some(item => item.applyTax === false);
      const orderHasTaxCollected = Math.abs(Number(o.tax) || 0) > 0.001;
      const treatEntireOrderAsNonTaxable = o.taxApplied === false || (!orderHasTaxCollected && !hasExplicitNonTaxableItems);
      const taxableItemSubtotal = treatEntireOrderAsNonTaxable ? 0 : rawTaxableItemSubtotal;
      const taxableRatio = orderItemSubtotal > 0 ? taxableItemSubtotal / orderItemSubtotal : 0;
      const taxableNet = Math.max(0, taxableItemSubtotal - (orderDiscountTotal * taxableRatio));
      const nonTaxableNet = Math.max(0, (orderItemSubtotal - taxableItemSubtotal) - (orderDiscountTotal * (1 - taxableRatio)));

      if (!o.isCancelled) {
        if (o.type === 'refund') {
          stats[date].subtotal -= o.subtotal;
          stats[date].discount -= (o.discount + (o.comboDiscount || 0));
          stats[date].tax -= o.tax;
          stats[date].rounding -= (o.rounding || 0);
          stats[date].total -= o.total; 
          stats[date].cost -= (o.totalCost || 0);
          stats[date].taxableSales -= taxableNet;
          stats[date].nonTaxableSales -= nonTaxableNet;
          stats[date].grossWithTax -= (Number(o.total) || 0);
          stats[date].refundTotal += (Number(o.total) || 0);
          stats[date].refundTax += (Number(o.tax) || 0);

          if (o.paymentMethod && stats[date].payments[o.paymentMethod] !== undefined) {
            stats[date].payments[o.paymentMethod] -= o.total;
          }
          
          o.items.forEach(item => {
            if (!stats[date].productsSold[item.id]) {
              stats[date].productsSold[item.id] = { code: item.code, name: item.name, spec: item.spec, qty: 0 };
            }
            stats[date].productsSold[item.id].qty -= item.qty;
          });
        } else {
          stats[date].subtotal += o.subtotal;
          stats[date].discount += (o.discount + (o.comboDiscount || 0));
          stats[date].tax += o.tax;
          stats[date].rounding += (o.rounding || 0);
          stats[date].total += o.total; 
          stats[date].cost += (o.totalCost || 0);
          stats[date].count += 1;
          stats[date].taxableSales += taxableNet;
          stats[date].nonTaxableSales += nonTaxableNet;
          stats[date].grossWithTax += (Number(o.total) || 0);
          
          if (o.paymentMethod && stats[date].payments[o.paymentMethod] !== undefined) {
            stats[date].payments[o.paymentMethod] += o.total;
          }
          
          o.items.forEach(item => {
            if (!stats[date].productsSold[item.id]) {
              stats[date].productsSold[item.id] = { code: item.code, name: item.name, spec: item.spec, qty: 0 };
            }
            stats[date].productsSold[item.id].qty += item.qty;
          });
        }
      } else {
        stats[date].voids += 1;
      }
    });

    stockAdjustments.forEach(adj => {
      const date = adj.businessDate || (adj.createdAt || '').slice(0, 10);
      if (!date) return;
      if (!stats[date]) {
        stats[date] = {
          subtotal: 0, discount: 0, tax: 0, total: 0, cost: 0, count: 0, voids: 0, rounding: 0,
          taxableSales: 0, nonTaxableSales: 0, grossWithTax: 0, refundTotal: 0, refundTax: 0,
          stockLossCost: 0, stockAdjustments: [],
          payments: { 'Debit': 0, 'Credit': 0, 'E-Transfer': 0, 'Cash': 0 },
          dailyOrders: [], productsSold: {}
        };
      }
      stats[date].stockAdjustments.push(adj);
      if (adj.type === 'damaged' || adj.type === 'loss') {
        stats[date].stockLossCost += Math.max(0, Number(adj.totalCost) || 0);
      }
    });

    return Object.entries(stats).sort((a, b) => b[0].localeCompare(a[0]));
  }, [orders, stockAdjustments, getBusinessDate]);

  const filteredProducts = useMemo(() => {
    if (activeCategory !== 'Products') return [];
    const query = searchQuery.toLowerCase();
    return products.filter(p => 
      p.name.toLowerCase().includes(query) || String(p.code).toLowerCase().includes(query)
    );
  }, [products, activeCategory, searchQuery]);

  const filteredOrders = useMemo(() => {
    const query = orderSearchQuery.toLowerCase();
    const normQuery = normalizeCode(orderSearchQuery); 
    return orders.filter(o => {
      const isRetro = !!o.isBackdated;
      const isRefund = o.type === 'refund';

      if (activeOrderTab === 'regular' && (isRetro || isRefund)) return false;
      if (activeOrderTab === 'retroactive' && !isRetro) return false;
      if (activeOrderTab === 'refunds' && !isRefund) return false;

      const matchesSearch = o.id.toLowerCase().includes(query) || 
                            o.timestamp.toLowerCase().includes(query) || 
                            (o.paymentMethod || '').toLowerCase().includes(query) ||
                            (o.transactionRef || '').toLowerCase().includes(query) ||
                            o.items.some(item => 
                               normalizeCode(item.code).includes(normQuery) || 
                               (item.name || '').toLowerCase().includes(query)
                            );

      let matchesDate = true;
      if (orderDateFilter) {
         const oDate = getBusinessDate(o);
         matchesDate = oDate === orderDateFilter;
      }
      return matchesSearch && matchesDate;
    });
  }, [orders, orderSearchQuery, orderDateFilter, activeOrderTab, normalizeCode, getBusinessDate]);

  const paginatedOrders = useMemo(() => {
     const startIndex = (ordersPage - 1) * ordersPerPage;
     return filteredOrders.slice(startIndex, startIndex + ordersPerPage);
  }, [filteredOrders, ordersPage, ordersPerPage]);

  const filteredDailyStats = useMemo(() => {
     if (!reportDateFilter) return dailyStats;
     return dailyStats.filter(([date]) => date === reportDateFilter);
  }, [dailyStats, reportDateFilter]);

  const paginatedDailyStats = useMemo(() => {
     const startIndex = (reportsPage - 1) * reportsPerPage;
     return filteredDailyStats.slice(startIndex, startIndex + reportsPerPage);
  }, [filteredDailyStats, reportsPage, reportsPerPage]);

  const generateOrderId = useCallback((targetDate = new Date()) => {
    const yyyy = targetDate.getFullYear().toString();
    const mm = (targetDate.getMonth() + 1).toString().padStart(2, '0');
    const prefix = yyyy + mm; 
    
    const monthOrders = orders.filter(o => o.type !== 'refund' && o.id.startsWith(prefix));
    let nextSeq = monthOrders.length > 0 ? Math.max(...monthOrders.map(o => parseInt(o.id.slice(6), 10) || 0)) + 1 : 1;
    return prefix + nextSeq.toString().padStart(4, '0');
  }, [orders]);

  const updateQuantity = useCallback((productId, delta, exactQty = null) => {
    setCart(prev => {
      const existingItem = prev.find(i => String(i.id) === String(productId));
      if (!existingItem) return prev;
      
      let maxStock = existingItem.isQuickItem ? 999999 : 0;
      if (!existingItem.isQuickItem) {
          const prod = productsRef.current.find(p => String(p.id) === String(productId));
          if (!prod) return prev;
          maxStock = prod.inStock;
      }

      let newQty = exactQty !== null ? exactQty : existingItem.qty + delta;

      if (newQty > maxStock) {
        showNotification(`⚠️ Max available stock is ${maxStock}`);
        newQty = maxStock; 
      }
      
      if (newQty <= 0) {
        return prev.filter(item => String(item.id) !== String(productId));
      }

      return prev.map(item => String(item.id) === String(productId) ? { ...item, qty: newQty } : item);
    });
  }, [showNotification]);

  const removeFromCart = useCallback((productId) => {
    setCart(prev => prev.filter(item => String(item.id) !== String(productId)));
  }, []);

  const clearCart = useCallback(() => { 
    setCart([]); 
    setCartDiscountPercent(0); 
    setCartDiscountFixedAmount(0); 
    setApplyTax(true);
  }, []);

  const handleReorder = useCallback((order) => {
    if (order.type === 'refund') {
        return showNotification("⚠️ Cannot reorder a refund receipt.");
    }
    let newCart = [...cart];
    let addedCount = 0;
    let missingCount = 0;

    order.items.forEach(orderItem => {
        if (orderItem.isQuickItem) {
            const cartIndex = newCart.findIndex(c => String(c.id) === String(orderItem.id));
            if (cartIndex !== -1) {
                newCart[cartIndex] = { ...newCart[cartIndex], qty: newCart[cartIndex].qty + orderItem.qty };
            } else {
                newCart.push({ ...orderItem, qty: orderItem.qty });
            }
            addedCount += orderItem.qty;
            return;
        }

        const product = products.find(p => String(p.id) === String(orderItem.id));
        if (product) {
            const currentCartQty = newCart.find(c => String(c.id) === String(product.id))?.qty || 0;
            const availableToAdd = Math.max(0, product.inStock - currentCartQty);
            const qtyToAdd = Math.min(availableToAdd, orderItem.qty);
            
            if (qtyToAdd > 0) {
                const cartIndex = newCart.findIndex(c => String(c.id) === String(product.id));
                if (cartIndex !== -1) {
                    newCart[cartIndex] = { ...newCart[cartIndex], qty: newCart[cartIndex].qty + qtyToAdd };
                } else {
                    newCart.push({ ...product, qty: qtyToAdd });
                }
                addedCount += qtyToAdd;
                if (qtyToAdd < orderItem.qty) missingCount++;
            } else {
                missingCount++;
            }
        } else {
            missingCount++;
        }
    });

    if (addedCount > 0) setCart(newCart);

    if (addedCount > 0 && missingCount === 0) showNotification("🛒 All items added to cart!");
    else if (addedCount > 0 && missingCount > 0) showNotification("🛒 Partially added. Some items out of stock.");
    else showNotification("⚠️ Cannot reorder: Items out of stock.");
  }, [cart, products, showNotification]);

  const handleCheckout = useCallback(() => {
    if (cart.length === 0) return;
    setCheckoutTotal(cartFinalTotal);
    setCheckoutStep('select-method');
    setSelectedMethod('');
    setAmountReceived('');
    setTransactionRef('');
    setIsBackdated(false);
    setCustomDateTime('');
    setShowCheckoutModal(true);
  }, [cart.length, cartFinalTotal]);

  const validateCartStock = useCallback(() => {
    for (const item of cart) {
      if (item.isQuickItem) continue;
      const product = products.find(p => String(p.id) === String(item.id));
      if (!product) return { ok: false, message: `⚠️ Product not found: ${item.name}` };
      if (item.qty > product.inStock) return { ok: false, message: `⚠️ Not enough stock for ${item.name}. Available: ${product.inStock}` };
    }
    return { ok: true };
  }, [cart, products]);

  const sendManualEmail = useCallback((type, payloadData, targetEmail) => {
    if (!RECEIPT_EMAIL_WEB_APP_URL) return;
    try {
      const body = { secret: RECEIPT_EMAIL_SECRET, customerEmail: targetEmail, type: type };
      
      if (type === 'receipt') {
         body.order = payloadData;
      } else {
         body.reportData = payloadData;
      }

      fetch(RECEIPT_EMAIL_WEB_APP_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body)
      }).then(async (res) => {
          let result = null;
          try { result = await res.json(); } catch (e) {}
          if (result && result.success === false) {
              throw new Error(result.message || 'Email service returned an error.');
          }
          showNotification(`📧 ${type === 'receipt' ? 'Receipt' : 'Report'} email request sent to ${targetEmail}.`);
      }).catch(err => {
          console.error("Email failed:", err);
          showNotification("❌ Email request failed. Check Apps Script CORS/deployment and connection.");
      });
    } catch (err) {
      console.error("Email error:", err);
      showNotification("❌ An error occurred while sending.");
    }
  }, [showNotification]);

  const handleSendEmailSubmit = useCallback(() => {
     if (!emailModal.emailInput || !emailModal.emailInput.includes('@')) {
        showNotification("⚠️ Please enter a valid email address.");
        return;
     }
     sendManualEmail(emailModal.type, emailModal.payload, emailModal.emailInput);
     setEmailModal({ isOpen: false, type: null, payload: null, emailInput: '' });
  }, [emailModal, sendManualEmail, showNotification]);

  const completeCheckout = useCallback((method, finalCashTotal = null, amountTendered = 0, txRef = '') => {
    if (isProcessingCheckoutRef.current) return;
    isProcessingCheckoutRef.current = true;
    setIsProcessingCheckout(true);

    const releaseCheckoutLock = () => {
      isProcessingCheckoutRef.current = false;
      setIsProcessingCheckout(false);
    };

    const stockCheck = validateCartStock();
    if (!stockCheck.ok) { releaseCheckoutLock(); return showNotification(stockCheck.message); }

    if (isBackdated) {
        if (!customDateTime) { releaseCheckoutLock(); return showNotification("⚠️ Please select a past date & time."); }
        const checkDate = new Date(customDateTime);
        if (isNaN(checkDate.getTime())) { releaseCheckoutLock(); return showNotification("⚠️ Invalid date & time format."); }
    }

    if (method === 'Cash') {
        openCashDrawer(false); 
    }

    const targetDate = (isBackdated && customDateTime) ? new Date(customDateTime) : new Date();

    const yy = targetDate.getFullYear();
    const mm = String(targetDate.getMonth() + 1).padStart(2, '0');
    const dd = String(targetDate.getDate()).padStart(2, '0');
    const businessDate = `${yy}-${mm}-${dd}`;

    const orderId = generateOrderId(targetDate);
    const orderTotalCost = cart.reduce((sum, item) => sum + ((item.cost || 0) * item.qty), 0);
    
    const actualTotal = finalCashTotal !== null ? finalCashTotal : cartFinalTotal;
    const roundingDiff = finalCashTotal !== null ? Math.round((finalCashTotal - cartFinalTotal) * 100) / 100 : 0;

    const newOrder = {
      id: orderId, type: 'sale', timestamp: formatEnglishDateTime(targetDate), createdAt: targetDate.toISOString(), businessDate,
      items: [...cart], subtotal: cartSubtotal, comboDiscount: comboDiscountAmount,
      discount: cartDiscountAmount, tax: taxAmount, total: actualTotal, rounding: roundingDiff, taxApplied: applyTax,
      amountTendered, totalCost: orderTotalCost, paymentMethod: method, transactionRef: txRef,
      isCancelled: false, isBackdated: isBackdated 
    };
    
    setOrders(prev => [newOrder, ...prev]);

    setProducts(prev => prev.map(p => {
      const soldItem = cart.find(item => String(item.id) === String(p.id) && !item.isQuickItem);
      return soldItem ? { ...p, inStock: Math.max(0, p.inStock - soldItem.qty) } : p;
    }));

    setShowCheckoutModal(false);
    clearCart();
    
    const receivedAmount = parseFloat(amountTendered) || 0;
    let changeMsg = '';
    if (method === 'Cash' && receivedAmount > actualTotal) {
        changeMsg = ` | Change: $${(receivedAmount - actualTotal).toFixed(2)}`;
    }
    showNotification(isBackdated ? `🛒 Past Order Created: #${orderId}` : `🛒 Order Completed: #${orderId} via ${method}${changeMsg}`);

    autoSaveReceiptPDF('receipt', newOrder);
    maybeAutoPrintReceipt('receipt', newOrder);
    releaseCheckoutLock();
  }, [isBackdated, validateCartStock, customDateTime, openCashDrawer, generateOrderId, cart, cartFinalTotal, cartSubtotal, comboDiscountAmount, cartDiscountAmount, taxAmount, applyTax, clearCart, showNotification, autoSaveReceiptPDF, maybeAutoPrintReceipt]); 

  const toggleOrderVoid = useCallback((orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;
    const isVoiding = !order.isCancelled;

    showConfirm("Confirm Action", isVoiding ? `Void Order #${orderId}?` : `Restore Order #${orderId}?`, () => {
      setProducts(prev => prev.map(p => {
        const orderItem = order.items.find(item => String(item.id) === String(p.id) && !item.isQuickItem);
        if (orderItem) {
            if (order.type === 'refund') {
                return { ...p, inStock: Math.max(0, p.inStock + (isVoiding ? -orderItem.qty : orderItem.qty)) };
            } else {
                return { ...p, inStock: Math.max(0, p.inStock + (isVoiding ? orderItem.qty : -orderItem.qty)) };
            }
        }
        return p;
      }));
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, isCancelled: isVoiding } : o));
      showNotification(isVoiding ? "🗑️ Order Voided" : "♻️ Order Restored");
    });
  }, [orders, showConfirm, showNotification]);

  const permanentlyDeleteOrder = useCallback((orderId) => {
      showConfirm("🚨 CRITICAL WARNING 🚨", `Are you sure you want to PERMANENTLY DELETE order #${orderId}?\nThis cannot be undone.`, () => {
          setOrders(prev => prev.filter(o => o.id !== orderId));
          showNotification("🗑️ Order permanently deleted.");
      }, closeDialog, 'DELETE', 'Cancel');
  }, [showConfirm, closeDialog, showNotification]);
  
  const handleSaveTransactionRef = useCallback(() => {
    setOrders(prev => prev.map(o => o.id === editRefModal.orderId ? { ...o, transactionRef: editRefModal.refInput } : o));
    setEditRefModal({ isOpen: false, orderId: null, refInput: '' });
    showNotification("✅ Transaction Reference Updated");
  }, [editRefModal, showNotification]);

  const handleSaveStockAdjustment = useCallback(() => {
    const product = products.find(p => String(p.id) === String(stockAdjustmentModal.productId));
    if (!product) return showNotification("⚠️ Please select a product.");

    const qty = Math.max(1, parseInt(stockAdjustmentModal.qty, 10) || 0);
    if (!qty) return showNotification("⚠️ Please enter a valid quantity.");
    if (qty > (product.inStock || 0)) {
      return showNotification(`⚠️ Not enough stock. Current stock: ${product.inStock || 0}`);
    }

    const reason = stockAdjustmentModal.reason || 'Damaged';
    const type = reason.toLowerCase().includes('damage') ? 'damaged' : 'loss';
    const businessDate = stockAdjustmentModal.businessDate || getLocalDateString();
    const unitCost = Math.max(0, Number(product.cost) || 0);
    const adjustment = {
      id: `ADJ_${Date.now()}`,
      type,
      reason,
      note: stockAdjustmentModal.note || '',
      productId: product.id,
      code: product.code,
      name: product.name,
      spec: product.spec || '',
      qty,
      unitCost,
      totalCost: unitCost * qty,
      previousStock: product.inStock || 0,
      newStock: Math.max(0, (product.inStock || 0) - qty),
      businessDate,
      createdAt: new Date().toISOString()
    };

    setProducts(prev => prev.map(p => String(p.id) === String(product.id) ? { ...p, inStock: adjustment.newStock } : p));
    setStockAdjustments(prev => [adjustment, ...prev]);
    setStockAdjustmentModal({ isOpen: false, productId: '', qty: '', reason: 'Damaged', note: '', businessDate: getLocalDateString() });
    setStockAdjustmentSearch('');
    showNotification(`✅ Stock adjusted: ${product.name} -${qty}`);
  }, [products, stockAdjustmentModal, showNotification]);

  const handleBackupSystem = useCallback(() => {
    const backupData = {
       products: products, quickItems: quickItems, orders: orders, stockAdjustments: stockAdjustments,
       settings: { autoPrint, pinCode, enableCashDrawer }, timestamp: new Date().toISOString()
    };
    const fileName = `TSV_POS_Backup_${new Date().toISOString().slice(0,10)}.json`;
    saveFile(fileName, JSON.stringify(backupData, null, 2), false, 'Backups');
  }, [products, quickItems, orders, stockAdjustments, autoPrint, pinCode, enableCashDrawer, saveFile]);

  const downloadAutoBackup = useCallback((entry) => {
      const backupEntry = typeof entry === 'string'
        ? { key: entry, date: entry.replace('pos_autobackup_', ''), source: 'localStorage' }
        : entry;

      let data = backupEntry.source === 'localStorage' ? localStorage.getItem(backupEntry.key) : null;

      if (!data && backupEntry.source === 'electronAPI') {
          const electronAPI = getElectronAPI();
          if (electronAPI && typeof electronAPI.readAutoBackup === 'function') {
              try { data = electronAPI.readAutoBackup({ fileName: backupEntry.fileName, path: backupEntry.key, baseSavePath }); }
              catch (err) { console.error('Auto backup electronAPI read error', err); }
          }
      }

      if (!data && backupEntry.source === 'file') {
          const legacy = getLegacyElectronModules();
          if (legacy) {
              try { data = legacy.fs.readFileSync(backupEntry.key, 'utf8'); }
              catch (err) { console.error('Auto backup file read error', err); }
          }
      }

      const saveCleanBackup = (backupData) => {
          if (!backupData) return showNotification('⚠️ Auto-backup file not found.');
          const cleanDate = backupEntry.date || new Date().toISOString().slice(0, 10);
          const fileName = `AutoBackup_${cleanDate}.json`;
          saveFile(fileName, backupData, false, 'Backups/AutoBackups');
      };

      if (data && typeof data.then === 'function') {
          data.then(saveCleanBackup).catch(err => {
              console.error('Auto backup electronAPI read error', err);
              showNotification('⚠️ Auto-backup file not found.');
          });
          return;
      }

      saveCleanBackup(data);
  }, [saveFile, showNotification, baseSavePath]);

  const handleRestoreSystem = useCallback((e) => {
    const file = e.target.files[0];
    if (!file) return;
    
    showConfirm("⚠️ SYSTEM OVERWRITE WARNING ⚠️", "Are you sure you want to restore from this backup? Current data will be completely REPLACED!", () => {
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const data = JSON.parse(event.target.result);
            if (data.products && data.orders) {
                setProducts(data.products);
                setOrders(data.orders);
                if (data.quickItems) setQuickItems(data.quickItems);
                if (data.stockAdjustments) setStockAdjustments(data.stockAdjustments);
                if (data.settings) {
                    if (data.settings.pinCode) setPinCode(data.settings.pinCode);
                    if (data.settings.autoPrint !== undefined) setAutoPrint(data.settings.autoPrint);
                    if (data.settings.enableCashDrawer !== undefined) setEnableCashDrawer(data.settings.enableCashDrawer);
                }
                showNotification("✅ System Restored Successfully!");
                setShowSettingsModal(false);
            } else {
               showAlert("Error", "Invalid Backup File Format");
            }
          } catch (err) {
            showAlert("Error", "Failed to read backup file");
          }
        };
        reader.readAsText(file);
    });
    e.target.value = '';
  }, [showConfirm, showAlert, showNotification]);

  const executeFullSystemReset = useCallback(() => {
    showPrompt("🚨 CRITICAL WARNING 🚨", "This will DELETE ALL Products, Orders, Quick Items and reset settings to default.\n\nType \"RESET\" to confirm:", "", (val) => {
        if (val === "RESET") {
            setProducts([]); setQuickItems([]); setOrders([]); setStockAdjustments([]); setCart([]); setRefundCart([]);
            setPinCode('0000'); setAutoPrint(true); setEnableCashDrawer(true);
            localStorage.removeItem('pos_products'); localStorage.removeItem('pos_quick_items');
            localStorage.removeItem('pos_orders'); localStorage.removeItem('pos_stock_adjustments'); localStorage.removeItem('pos_pin_code');
            localStorage.removeItem('pos_auto_print'); localStorage.removeItem('pos_enable_cash_drawer');
            showNotification("🔄 System Factory Reset Complete");
            setShowSettingsModal(false);
        } else {
            showNotification("❌ Reset Cancelled");
        }
    });
  }, [showPrompt, showNotification]);

  useEffect(() => {
    const handleAfterPrint = () => {
       setPrintData(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const handlePrint = useCallback((type, data) => {
    setPrintData({ type, data });
    setTimeout(() => {
      window.print();
    }, 300);
  }, []);

  const openEditModal = useCallback((product) => {
    setEditModal({ isOpen: true, product: product, draft: { ...product } });
    setOpenMenuId(null);
  }, []);

  const deleteProduct = useCallback((id) => {
     showConfirm("Confirm Deletion", "Are you sure you want to delete this product?", () => {
         const productToDelete = products.find(p => p.id === id);
         if (productToDelete) {
             setLastDeletedProduct(productToDelete);
         }

         setProducts(prev => prev.filter(p => p.id !== id));
         setCart(prev => prev.filter(c => c.id !== id));
         setRefundCart(prev => prev.filter(c => c.id !== id));
         showNotification("🗑️ Deleted successfully. Press Ctrl+Z (or Cmd+Z) to undo.");
     });
     setOpenMenuId(null);
  }, [products, showConfirm, showNotification]);

  const handleSaveEdit = useCallback(() => {
    const { draft, product } = editModal;
    
    const newCode = normalizeCode(draft.code);
    if (!newCode) return showNotification("⚠️ Barcode cannot be empty");
    if (barcodeExists(newCode, product.id)) return showNotification("⚠️ Barcode already exists");
    if (!String(draft.name).trim()) return showNotification("⚠️ Name cannot be empty");

    const updatedProduct = {
      ...product,
      code: newCode, name: draft.name, spec: draft.spec || '',
      price: Math.max(0, parseFloat(draft.price) || 0),
      cost: Math.max(0, parseFloat(draft.cost) || 0),
      inStock: Math.max(0, parseInt(draft.inStock, 10) || 0)
    };

    setProducts(prev => prev.map(p => String(p.id) === String(product.id) ? updatedProduct : p));
    setEditModal({ isOpen: false, product: null, draft: {} });
    showNotification("✅ Product Updated");
  }, [editModal, normalizeCode, barcodeExists, showNotification]);

  const deleteQuickItem = useCallback((id) => {
     showConfirm("Confirm Deletion", "Delete this quick item?", () => {
         setQuickItems(prev => prev.filter(q => q.id !== id));
     });
  }, [showConfirm]);

  const executeResetDatabase = useCallback(() => {
    localStorage.removeItem('pos_products');
    setProducts(INITIAL_PRODUCTS);
    setCart([]); setRefundCart([]);
    showNotification("🔄 Database Cleared");
  }, [showNotification]);

  const executeOrderReset = useCallback(() => {
    localStorage.removeItem('pos_orders');
    localStorage.removeItem('pos_stock_adjustments');
    setOrders([]);
    setStockAdjustments([]);
    showNotification("🧹 Orders, Reports & Stock Adjustments Cleared");
  }, [showNotification]);

  const handleFileUpload = useCallback((e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target.result.replace(/^\uFEFF/, '');
        const rows = text.split(/\r?\n/).filter(row => row.trim() !== '');
        
        const parseCSVRow = (str) => {
          const result = [];
          let cur = '', inQuotes = false;
          for (let i = 0; i < str.length; i++) {
            if (str[i] === '"') {
              if (inQuotes && str[i+1] === '"') {
                cur += '"'; i++;
              } else {
                inQuotes = !inQuotes; 
              }
            } else if (str[i] === ',' && !inQuotes) {
              result.push(cur); cur = '';
            } else {
              cur += str[i];
            }
          }
          result.push(cur);
          return result.map(c => c.trim());
        };

        let headerIdx = -1, headers = [];
        for(let i = 0; i < Math.min(15, rows.length); i++) {
          const cols = parseCSVRow(rows[i]).map(c => c.toLowerCase());
          if(cols.some(c => c.includes('code') || c.includes('name') || c.includes('price'))) { 
            headerIdx = i; headers = cols; break; 
          }
        }
        if (headerIdx === -1) {
           return showNotification("⚠️ CSV format not recognized!");
        }
        
        const getIdx = (keywords) => headers.findIndex(h => keywords.some(k => h.includes(k)));
        const cId = getIdx(['code']), nId = getIdx(['item name', 'name', 'product']), sId = getIdx(['specification', 'spec']);
        const pId = getIdx(['selling price', 'price']), cstId = getIdx(['cost']);
        const stkId = getIdx(['stock', 'inventory', 'qty']), bwId = getIdx(['bundlewith', 'combo']), bdId = getIdx(['bundlediscount', 'combodisc']);

        const newProducts = [];
        for(let i = headerIdx + 1; i < rows.length; i++) {
          const cols = parseCSVRow(rows[i]);
          if(cols.join('').trim() === '') continue;
          
          let parsedStock = null;
          if (stkId !== -1 && cols[stkId] !== undefined && cols[stkId].trim() !== '') {
              parsedStock = Math.max(0, parseInt(cols[stkId].toString().replace(/[^0-9]+/g,""), 10) || 0);
          }

          newProducts.push({ 
            id: `csv_${Date.now()}_${i}`, 
            code: String(cId !== -1 && cols[cId] ? cols[cId] : `SKU${Date.now()+i}`), 
            name: nId !== -1 && cols[nId] ? cols[nId] : 'Unnamed Item', 
            spec: sId !== -1 && cols[sId] ? cols[sId] : '',
            price: pId !== -1 && cols[pId] ? parseFloat(cols[pId].toString().replace(/[^0-9.-]+/g,"")) || 0 : 0, 
            cost: cstId !== -1 && cols[cstId] ? parseFloat(cols[cstId].toString().replace(/[^0-9.-]+/g,"")) || 0 : 0, 
            inStock: parsedStock, 
            bundleWith: String((bwId !== -1 && cols[bwId] ? cols[bwId] : '') || ''), 
            bundleDiscount: bdId !== -1 && cols[bdId] ? parseFloat(cols[bdId].toString().replace(/[^0-9.-]+/g,"")) || 0 : 0 
          });
        }

        const existingCodeMap = new Map(products.map(p => [normalizeCode(p.code), p]));
        const seenImportCodes = new Set();
        const duplicatesInFile = [];
        const cleanNewProducts = [];
        const cleanUpdatedProducts = [];

        newProducts.forEach(p => {
          const code = normalizeCode(p.code);
          if (!code) return;
          
          if (seenImportCodes.has(code)) {
             duplicatesInFile.push(p.code); return;
          }
          seenImportCodes.add(code);

          if (existingCodeMap.has(code)) {
             const existingP = existingCodeMap.get(code);
             cleanUpdatedProducts.push({
                ...existingP, name: p.name, spec: p.spec, price: p.price, cost: p.cost,
                inStock: p.inStock !== null ? p.inStock : existingP.inStock,
                bundleWith: p.bundleWith, bundleDiscount: p.bundleDiscount
             });
          } else {
             cleanNewProducts.push({ ...p, inStock: p.inStock !== null ? p.inStock : 0 });
          }
        });

        if (cleanNewProducts.length === 0 && cleanUpdatedProducts.length === 0) {
           return showNotification("⚠️ No products to import or update.");
        }

        let message = `New products: ${cleanNewProducts.length}\nUpdated products: ${cleanUpdatedProducts.length}`;
        if (duplicatesInFile.length > 0) message += `\nSkipped duplicate rows in CSV: ${duplicatesInFile.length}`;
        message += `\n\nContinue Import?`;

        showConfirm("Import Summary", message, () => {
          setProducts(prev => {
              const updateMap = new Map(cleanUpdatedProducts.map(up => [normalizeCode(up.code), up]));
              const updatedList = prev.map(p => {
                  const norm = normalizeCode(p.code);
                  return updateMap.has(norm) ? updateMap.get(norm) : p;
              });
              const finalProds = [...updatedList, ...cleanNewProducts];
              localStorage.setItem('pos_products', JSON.stringify(finalProds));
              return finalProds;
          });
          showNotification(`✅ Imported ${cleanNewProducts.length} new, updated ${cleanUpdatedProducts.length} existing`); 
        });
      } catch (err) {
         console.error("CSV Parse Error:", err);
         showAlert("Error", "Failed to parse CSV. Check file formatting.");
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }, [products, normalizeCode, showNotification, showConfirm, showAlert]);

  const handleExportCSV = useCallback(() => {
    let exportData = products;
    
    if (exportData.length === 0) {
      try {
        const saved = localStorage.getItem('pos_products');
        if (saved) exportData = JSON.parse(saved);
      } catch (e) {}
    }

    if (exportData.length === 0) {
      return showNotification("⚠️ No products available to export.");
    }

    const headers = ['Code', 'Item Name', 'Specification', 'Selling Price', 'Cost', 'Stock', 'BundleWith', 'BundleDiscount'];
    const csvRows = [headers.join(',')];
    
    exportData.forEach(p => {
        csvRows.push([
            escapeCSV(p.code), escapeCSV(p.name), escapeCSV(p.spec),
            p.price, p.cost || 0, p.inStock, escapeCSV(p.bundleWith), p.bundleDiscount || 0
        ].join(','));
    });
    
    const csvContent = '\uFEFF' + csvRows.join('\n');
    saveFile(`POS_Inventory_${new Date().toISOString().slice(0,10)}.csv`, csvContent, false, 'Backups');
  }, [products, escapeCSV, saveFile, showNotification]);

  handleExportCSVRef.current = handleExportCSV;

  const PaginationControls = ({ currentPage, setPage, perPage, setPerPage, totalItems, options }) => {
    const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
    if (totalItems === 0) return null;
    return (
        <div className="flex justify-between items-center bg-white p-4 rounded-2xl shadow-sm border border-slate-200 mt-4 print:hidden">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-500">
                <span>Show:</span>
                <select value={perPage} onChange={e => { setPerPage(Number(e.target.value)); setPage(1); }} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 outline-none focus:ring-2 focus:ring-brand-brown/50 cursor-pointer">
                    {options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                </select>
                <span>/ page</span>
            </div>
            <div className="flex items-center gap-4">
                <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="px-4 py-2 rounded-lg font-bold text-sm bg-slate-100 text-slate-600 hover:bg-brand-cream hover:text-brand-brown disabled:opacity-50 disabled:cursor-not-allowed transition-colors">Previous</button>
                <span className="text-sm font-bold text-slate-500">Page {currentPage} of {totalPages}</span>
                <button disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} className="px-4 py-2 rounded-lg font-bold text-sm bg-slate-100 text-slate-600 hover:bg-brand-cream hover:text-brand-brown disabled:opacity-50 disabled:cursor-not-allowed transition-colors">Next</button>
            </div>
        </div>
    );
  };

  return (
    <div className="min-h-screen flex flex-col md:flex-row font-sans relative print:block">
      
      {printData && (
        <style>
          {printData?.type === 'receipt' || printData?.type === 'refund-receipt'
            ? `@media print { 
                 @page { size: 80mm auto; margin: 0; } 
                 body { padding: 0; } 
                 #print-area { padding: 5mm; width: 80mm; background-color: #fff !important; } 
                 #print-area, #print-area * { color: #000 !important; background-color: transparent !important; border-color: #000 !important; box-shadow: none !important; } 
               }`
            : `@media print { 
                 @page { size: auto; margin: 10mm; } 
                 #print-area { padding: 0; width: 100%; background-color: #fff !important; } 
                 #print-area, #print-area * { color: #000 !important; background-color: transparent !important; border-color: #000 !important; box-shadow: none !important; } 
               }`
          }
        </style>
      )}

      <div className="flex-1 flex flex-col h-screen overflow-hidden print:hidden">
        {isRefundMode && (
          <div className="bg-red-500 text-white font-black text-center py-2 uppercase tracking-widest text-sm flex justify-center items-center gap-4 shadow-sm z-50 relative">
             <span><i className="ph-bold ph-warning"></i> REFUND MODE ACTIVE</span>
             <button onClick={exitRefundMode} className="bg-white/20 hover:bg-white/30 px-4 py-1.5 rounded-full text-[10px] transition-colors ml-4 border border-white/40">Exit Refund Mode</button>
          </div>
        )}

        <header className="bg-white shadow-sm p-4 flex flex-col sm:flex-row justify-between items-center z-10 gap-4 border-b border-brand-brown/10">
          <div className="flex items-center gap-3">
            <img src={LOGO_URL} alt="The Stationery Village" className="h-12 w-auto object-contain" onError={(e) => { e.target.style.display = 'none'; }} />
            <h1 className="text-2xl font-black tracking-tight text-brand-brown hidden sm:block">The Stationery Village</h1>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button onClick={toggleFullscreen} className={`px-3 py-2.5 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm border ${isFullscreen ? 'bg-slate-800 text-white border-slate-700' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`} title="Toggle Fullscreen">
              <i className={`ph-bold ${isFullscreen ? 'ph-corners-in' : 'ph-corners-out'} text-[18px]`}></i>
              <span className="hidden sm:inline whitespace-nowrap">Fullscreen</span>
            </button>

            <button onClick={() => setAutoPrint(!autoPrint)} className={`px-3 py-2.5 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm border ${autoPrint ? 'bg-emerald-50 text-emerald-600 border-emerald-200 hover:bg-emerald-100' : 'bg-white text-slate-400 border-slate-200 hover:bg-slate-50'}`} title="Toggle Auto Print Receipt">
              <i className={`ph ${autoPrint ? 'ph-printer' : 'ph-x-circle'} text-[18px]`}></i>
              <span className="hidden sm:inline whitespace-nowrap">Auto Print: {autoPrint ? 'ON' : 'OFF'}</span>
            </button>

            <div className="flex items-center gap-2">
              <div className="relative w-full sm:w-56">
                <i className="ph ph-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[20px]"></i>
                <input 
                  type="text" 
                  onFocus={e => e.target.select()} 
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && activeCategory === 'Products' && searchQuery.trim() !== '') {
                      const normQuery = normalizeCode(searchQuery);
                      const product = products.find(p => normalizeCode(p.code) === normQuery);
                      if (product) {
                        if(isRefundMode) {
                          addToRefundCart(product);
                        } else {
                          addToCart(product);
                        }
                        setSearchQuery('');
                      }
                    }
                  }}
                  placeholder={activeCategory === 'Orders' ? "Search orders/items..." : "Search products/barcode..."} 
                  value={activeCategory === 'Orders' ? orderSearchQuery : searchQuery} 
                  onChange={(e) => activeCategory === 'Orders' ? setOrderSearchQuery(e.target.value) : setSearchQuery(e.target.value)} 
                  className="w-full pl-10 pr-10 py-2 bg-slate-100 border-transparent rounded-full focus:bg-white focus:ring-2 focus:ring-brand-brown outline-none transition-all shadow-inner font-bold text-sm" 
                />
                {(activeCategory === 'Orders' ? orderSearchQuery : searchQuery) && (
                  <button onClick={() => activeCategory === 'Orders' ? setOrderSearchQuery('') : setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500 transition-colors"><i className="ph-fill ph-x-circle text-[18px]"></i></button>
                )}
              </div>
            </div>
            
            <button onClick={() => requirePin('import_csv')} className="cursor-pointer bg-slate-100 hover:bg-brand-cream text-slate-600 p-2.5 rounded-full transition-colors flex items-center justify-center" title="Import CSV">
              <i className="ph ph-upload-simple text-[20px]"></i>
            </button>
            <input id="csvUpload" type="file" accept=".csv" onChange={handleFileUpload} className="hidden" />

            <button onClick={() => requirePin('export_csv')} className="bg-brand-cream/50 hover:bg-brand-cream text-brand-brown p-2.5 rounded-full transition-colors flex items-center justify-center" title="Export CSV">
              <i className="ph ph-download-simple text-[20px]"></i>
            </button>

            <button onClick={() => requirePin('open_drawer')} className="bg-slate-100 hover:bg-slate-200 text-slate-600 p-2.5 rounded-full transition-colors flex items-center justify-center border border-slate-200" title="Open Cash Drawer">
              <i className="ph-fill ph-door-open text-[20px]"></i>
            </button>

            <button onClick={requestRefundPassword} className={`p-2.5 rounded-full transition-colors flex items-center justify-center ${isRefundMode ? 'bg-red-100 text-red-600' : 'bg-red-50 hover:bg-red-100 text-red-500'}`} title="Refund Mode">
              <i className="ph-fill ph-arrow-u-down-left text-[20px]"></i>
            </button>

            <button onClick={() => requirePin('settings')} className="bg-slate-100 hover:bg-slate-200 text-slate-600 p-2.5 rounded-full transition-colors flex items-center justify-center border border-slate-200" title="System Settings">
              <i className="ph-fill ph-gear text-[20px]"></i>
            </button>
          </div>
        </header>

        <div className="px-6 py-4 flex gap-3 overflow-x-auto no-scrollbar border-b border-slate-100 bg-white shadow-sm">
          {['Products', 'Quick Items', 'Discount', 'Orders', 'Reports'].map(tab => (
            <button 
              key={tab} 
              onClick={() => setActiveCategory(tab)} 
              className={`px-8 py-2.5 rounded-full whitespace-nowrap font-black transition-all text-sm select-none shadow-sm border flex items-center gap-2 ${activeCategory === tab ? 'bg-brand-brown text-white border-brand-brown' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`}
            >
              <i className={`ph-fill ${tab === 'Products' ? 'ph-package' : tab === 'Quick Items' ? 'ph-lightning' : tab === 'Discount' ? 'ph-tag' : tab === 'Orders' ? 'ph-receipt' : 'ph-chart-bar'} text-lg`}></i> {tab}
            </button>
          ))}
          <div className="flex-1"></div>
          {activeCategory === 'Products' && (
            <div className="flex gap-2 shrink-0">
              <button onClick={() => setStockAdjustmentModal({ isOpen: true, productId: '', qty: '', reason: 'Damaged', note: '', businessDate: getLocalDateString() })} className="px-4 py-2.5 rounded-full bg-red-50 text-red-600 font-black text-sm flex items-center gap-2 hover:bg-red-100 transition-colors shadow-sm border border-red-100">
                <i className="ph-bold ph-warning"></i> Stock Adjustment
              </button>
              <button onClick={() => setNewProductModal({ isOpen: true, code: '', name: '', spec: '', price: '', cost: '', inStock: '' })} className="px-4 py-2.5 rounded-full bg-brand-cream text-brand-brown font-black text-sm flex items-center gap-2 hover:bg-brand-brown hover:text-white transition-colors shadow-sm">
                <i className="ph-bold ph-plus"></i> Add Item
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 bg-slate-50/30">
          {activeCategory === 'Discount' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-6xl">
              {isRefundMode ? (
                 <div className="col-span-full py-20 text-center text-slate-400 font-bold border-2 border-dashed border-slate-200 rounded-3xl">
                    Discount panel is disabled in Refund Mode. <br/> Adjust the refund amount directly per item in the cart.
                 </div>
              ) : (
                <React.Fragment>
                  <div className="space-y-6">
                    <div className="bg-white rounded-3xl shadow-sm border border-slate-100 p-8">
                      <h3 className="text-xl font-black text-slate-800 mb-6 flex items-center gap-2"><i className="ph ph-tag text-brand-brown"></i> Custom Fixed Discount</h3>
                      <div className="flex gap-3 relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 font-black text-slate-400 text-lg">$</span>
                        <input type="number" onFocus={e => e.target.select()} value={customDiscountInput} onChange={(e) => setCustomDiscountInput(e.target.value)} placeholder="0.00" className="w-full pl-10 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-brand-brown/10 font-black text-lg" />
                        <button onClick={() => { const v = parseFloat(customDiscountInput); if (!isNaN(v)) { setCartDiscountPercent(0); setCartDiscountFixedAmount(v); setCustomDiscountInput(''); showNotification(`✅ Applied -$${v}`); } }} className="px-8 bg-brand-brown text-white font-black rounded-2xl shadow-lg shadow-brand-brown/20 hover:bg-brand-brown/90 transition-all active:scale-95">Apply</button>
                      </div>
                    </div>
                    <div className="bg-white rounded-3xl shadow-sm border border-slate-100 p-8">
                      <h3 className="text-xl font-black text-slate-800 mb-6 flex items-center gap-2"><i className="ph ph-percent text-brand-brown"></i> Custom Percent Discount</h3>
                      <div className="flex gap-3 relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 font-black text-slate-400 text-lg">%</span>
                        <input type="number" onFocus={e => e.target.select()} value={customPercentInput} onChange={(e) => setCustomPercentInput(e.target.value)} placeholder="e.g. 25" className="w-full pl-10 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-brand-brown/10 font-black text-lg" />
                        <button onClick={() => { const v = parseFloat(customPercentInput); if (!isNaN(v) && v >= 0 && v <= 100) { setCartDiscountFixedAmount(0); setCartDiscountPercent(v); setCustomPercentInput(''); showNotification(`✅ Applied ${v}% OFF`); } }} className="px-8 bg-slate-700 text-white font-black rounded-2xl shadow-lg shadow-slate-700/20 hover:bg-slate-800">Apply</button>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    {[30, 25, 20, 15, 10, 5].map(d => (
                      <button key={`disc-${d}`} onClick={() => { const isSame = cartDiscountPercent === d; setCartDiscountPercent(isSame ? 0 : d); setCartDiscountFixedAmount(0); showNotification(isSame ? `❌ Discount Removed` : `✅ Applied ${d}% OFF`); }} className={`rounded-3xl p-6 text-center transition-all flex flex-col justify-center items-center gap-2 border-2 ${cartDiscountPercent === d ? 'bg-brand-brown text-white border-brand-brown shadow-xl ring-8 ring-brand-brown/5' : 'bg-white border-slate-100 hover:border-brand-brown/50 text-slate-700 shadow-sm'}`}>
                        <h3 className="text-4xl font-black tracking-tighter">{d}%</h3>
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-60">OFF</p>
                      </button>
                    ))}
                  </div>
                </React.Fragment>
              )}
            </div>
          ) : activeCategory === 'Quick Items' ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              <button onClick={() => setNewQuickItemModal({ isOpen: true, name: '', price: '', applyTax: true })} className="bg-brand-cream/30 rounded-2xl border-2 border-dashed border-brand-brown/30 p-4 flex flex-col items-center justify-center min-h-[140px] hover:bg-brand-cream/80 hover:border-brand-brown transition-colors text-brand-brown shadow-sm active:scale-95">
                <i className="ph-bold ph-plus text-3xl mb-2"></i>
                <span className="font-bold text-sm">Add Quick Item</span>
              </button>
              {quickItems.map(q => (
                <div 
                  key={q.id} 
                  onClick={() => isRefundMode ? addToRefundCart({...q, isQuickItem: true, code: `Q_${q.id}`, cost: 0, inStock: 999999}) : addToCart({...q, isQuickItem: true, code: `Q_${q.id}`, cost: 0, inStock: 999999})} 
                  className={`bg-white rounded-2xl shadow-sm border p-4 cursor-pointer transition-all flex flex-col justify-between min-h-[140px] relative group border-slate-100 active:scale-95 ${isRefundMode ? 'hover:border-red-500 hover:shadow-xl hover:shadow-red-500/10' : 'hover:border-emerald-500 hover:shadow-xl hover:shadow-emerald-500/10'}`}
                >
                  <button onClick={(e) => { e.stopPropagation(); deleteQuickItem(q.id); }} className="absolute top-2 right-2 p-1.5 text-slate-200 hover:text-red-500 transition-colors z-20 hidden group-hover:block">
                    <i className="ph-fill ph-x-circle text-[22px]"></i>
                  </button>
                  <div>
                    <p className={`text-[10px] font-black uppercase tracking-widest mb-1 ${isRefundMode ? 'text-red-400' : 'text-emerald-500'}`}><i className="ph-fill ph-lightning"></i> QUICK ITEM</p>
                    <h3 className="text-sm font-bold text-slate-800 line-clamp-2 leading-snug">{q.name}</h3>
                  </div>
                  <div className="flex justify-between items-end mt-4">
                    <p className={`text-xl font-black font-mono tracking-tighter ${isRefundMode ? 'text-red-500' : 'text-emerald-600'}`}>${parseFloat(q.price || 0).toFixed(2)}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : activeCategory === 'Orders' ? (
            <div className="space-y-4 w-full max-w-5xl mx-auto overflow-x-hidden">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4 border-b border-slate-200 pb-4">
                <div className="flex gap-3 flex-wrap min-w-0">
                  <button onClick={() => setActiveOrderTab('regular')} className={`px-6 py-2.5 rounded-full font-bold text-sm transition-all shadow-sm border ${activeOrderTab === 'regular' ? 'bg-brand-brown text-white border-brand-brown' : 'bg-white text-slate-500 hover:bg-brand-cream border-slate-200'}`}>Sales Receipts</button>
                  <button onClick={() => setActiveOrderTab('retroactive')} className={`px-6 py-2.5 rounded-full font-bold text-sm transition-all shadow-sm border ${activeOrderTab === 'retroactive' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-500 hover:bg-amber-50 border-slate-200'}`}>Retroactive Orders</button>
                  <button onClick={() => setActiveOrderTab('refunds')} className={`px-6 py-2.5 rounded-full font-bold text-sm transition-all shadow-sm border ${activeOrderTab === 'refunds' ? 'bg-red-500 text-white border-red-500' : 'bg-white text-slate-500 hover:bg-red-50 border-slate-200'}`}>Refund Receipts</button>
                </div>
                <div className="flex gap-2 w-full sm:w-auto shrink-0 items-center justify-end">
                  <div className="relative flex-1 sm:flex-none">
                    <input type="date" value={orderDateFilter} onChange={(e) => setOrderDateFilter(e.target.value)} className="w-full sm:w-auto pl-4 pr-3 py-2.5 bg-slate-100 border-transparent rounded-full focus:bg-white focus:ring-2 focus:ring-brand-brown outline-none transition-all shadow-inner font-bold text-sm text-slate-600 cursor-pointer" title="Filter by date" />
                    {orderDateFilter && (
                      <button onClick={() => setOrderDateFilter('')} className="absolute right-0 top-1/2 -translate-y-1/2 -translate-x-full text-slate-400 hover:text-red-500 mr-1"><i className="ph-fill ph-x-circle"></i></button>
                    )}
                  </div>
                  <button onClick={() => setShowOrderCost(!showOrderCost)} className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl font-bold text-sm border transition-colors flex items-center justify-center gap-2 ${showOrderCost ? 'bg-brand-brown text-white border-brand-brown' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`}><i className={`ph ${showOrderCost ? 'ph-eye-slash' : 'ph-eye'} text-[18px]`}></i> {showOrderCost ? 'Hide Profit' : 'Show Profit'}</button>
                </div>
              </div>
              {paginatedOrders.length === 0 ? <div className="text-center py-20 text-slate-400 font-bold border-2 border-dashed border-slate-200 rounded-3xl">No matching orders found.</div> : paginatedOrders.map(o => (
                <div key={o.id} className={`bg-white rounded-2xl border transition-all ${o.isCancelled ? 'opacity-60 grayscale border-dashed border-red-200' : o.type === 'refund' ? 'border-red-200 shadow-sm' : 'border-slate-200 shadow-sm'}`}>
                  <div className={`px-6 py-4 border-b flex justify-between items-center rounded-t-2xl flex-wrap gap-2 min-w-0 ${o.type === 'refund' ? 'bg-red-50' : 'bg-slate-50/50'}`}>
                    <div className="flex items-center gap-4 flex-wrap min-w-0">
                      <span className={`font-mono font-bold text-lg ${o.isCancelled ? 'line-through text-red-500' : o.type === 'refund' ? 'text-red-600' : 'text-slate-900'}`}>#{o.id}</span>
                      <span className="text-xs text-slate-500 font-medium uppercase tracking-tighter">{o.timestamp}</span>
                      {o.isCancelled && <span className="bg-red-100 text-red-600 px-2 py-0.5 rounded text-[10px] font-black uppercase ring-1 ring-red-200">VOIDED</span>}
                      {!o.isCancelled && <span className="bg-emerald-100 text-emerald-600 px-2 py-0.5 rounded text-[10px] font-black uppercase ring-1 ring-emerald-200">{o.type === 'refund' ? 'REFUNDED' : 'PAID'}</span>}
                      {!o.isCancelled && <span className="bg-brand-cream text-brand-brown px-2 py-0.5 rounded text-[10px] font-black uppercase ring-1 ring-brand-brown/20 ml-2">{o.paymentMethod || 'Unknown'}</span>}
                      {o.isBackdated && <span className="bg-amber-100 text-amber-600 px-2 py-0.5 rounded text-[10px] font-black uppercase ring-1 ring-amber-200 ml-2">RETROACTIVE</span>}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button onClick={() => handleReorder(o)} disabled={o.type === 'refund'} className={`p-2 rounded-lg transition-colors ${o.type === 'refund' ? 'text-slate-300 cursor-not-allowed' : 'text-brand-brown hover:bg-brand-cream'}`} title="Reorder Items"><i className="ph ph-shopping-cart-simple text-[20px]"></i></button>
                      <button onClick={() => setEmailModal({ isOpen: true, type: 'receipt', payload: o, emailInput: '' })} className="p-2 text-slate-700 hover:bg-brand-cream rounded-lg transition-colors" title="Email Receipt"><i className="ph ph-envelope-simple text-[20px]"></i></button>
                      <button onClick={() => handlePrint(o.type === 'refund' ? 'refund-receipt' : 'receipt', o)} className="p-2 text-slate-700 hover:bg-brand-cream rounded-lg transition-colors" title="Print Receipt"><i className="ph ph-printer text-[20px]"></i></button>
                      
                      <button onClick={() => toggleOrderVoid(o.id)} className={`p-2 rounded-lg transition-colors ${o.isCancelled ? 'text-emerald-600 hover:bg-emerald-50' : 'text-red-500 hover:bg-red-50'}`} title={o.isCancelled ? "Restore Order" : "Void Order"}><i className={`ph-bold ${o.isCancelled ? 'ph-arrow-counter-clockwise' : 'ph-prohibit'} text-[20px]`}></i></button>

                      {o.isCancelled && (
                         <button onClick={() => permanentlyDeleteOrder(o.id)} className="p-2 text-red-600 hover:bg-red-100 rounded-lg transition-colors ml-2 border border-red-200" title="Permanently Delete">
                           <i className="ph-bold ph-trash text-[20px]"></i>
                         </button>
                      )}
                    </div>
                  </div>
                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="space-y-1 md:border-r border-slate-100 pr-0 md:pr-4">
                      {o.items.map((it, idx) => (
                        <div key={`item-${idx}`} className={`flex justify-between items-start text-sm ${o.isCancelled ? 'line-through decoration-red-400' : 'text-slate-600'}`}>
                          <span className="flex-1 min-w-0 break-words font-bold pr-2">
                            {it.isQuickItem && <i className="ph-fill ph-lightning text-emerald-500 mr-1"></i>}
                            {it.name} {it.spec && <span className="text-slate-400 font-normal ml-1">({it.spec})</span>} <span className="text-slate-400 font-black ml-1">x{it.qty}</span>
                            {showOrderCost && !it.isQuickItem && <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded ml-2 font-mono border border-slate-200 inline-block mt-1 sm:mt-0">Cost: ${(it.cost || 0).toFixed(2)}</span>}
                          </span>
                          <span className="font-mono ml-4 shrink-0 tracking-tighter font-bold">${(it.price * it.qty).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-col items-end justify-center w-full">
                      <div className={`text-xs font-bold text-slate-400 uppercase mb-1 space-y-1 w-full text-right ${o.isCancelled ? 'line-through decoration-red-300' : ''}`}>
                         <div className="flex justify-between"><span>Subtotal</span><span>${o.subtotal.toFixed(2)}</span></div>
                         {o.comboDiscount > 0 && <div className="flex justify-between text-emerald-600"><span>Combo Discount</span><span>-${o.comboDiscount.toFixed(2)}</span></div>}
                         {o.discount > 0 && <div className="flex justify-between text-amber-500"><span>Discount</span><span>-${o.discount.toFixed(2)}</span></div>}
                         <div className="flex justify-between font-bold"><span>{o.type === 'refund' ? 'Tax Refund (13%)' : 'Tax (13%)'}</span><span>+${o.tax.toFixed(2)}</span></div>
                         {showOrderCost && <div className="flex justify-between font-bold text-brand-brown border-t border-slate-100 pt-1 mt-1"><span>Total Cost</span><span>{o.type === 'refund' ? '+' : '-'}${(o.totalCost || 0).toFixed(2)}</span></div>}
                         {o.rounding !== undefined && Math.abs(o.rounding) > 0.001 && <div className="flex justify-between font-bold text-amber-500"><span>Rounding</span><span>{o.rounding > 0 ? '+' : ''}${o.rounding.toFixed(2)}</span></div>}
                      </div>
                      <div className={`text-3xl font-black mt-2 pt-2 border-t border-slate-50 w-full text-right ${o.isCancelled ? 'text-red-400 line-through' : o.type === 'refund' ? 'text-red-500' : 'text-brand-brown'}`}>CAD ${o.total.toFixed(2)}</div>
                      
                      <div className="text-[10px] text-slate-400 font-black uppercase mt-1 tracking-widest flex items-center justify-end gap-1">
                        via {o.paymentMethod}
                        {o.paymentMethod !== 'Cash' && (
                           <React.Fragment>
                               <span className="mx-1">•</span>
                               <span className="text-slate-500">Ref: {o.transactionRef || 'N/A'}</span>
                               <button 
                                  onClick={() => setEditRefModal({ isOpen: true, orderId: o.id, refInput: o.transactionRef || '' })} 
                                  className="ml-1 text-slate-300 hover:text-brand-brown bg-slate-50 p-1 rounded transition-colors"
                                  title="Edit Transaction Reference"
                               >
                                   <i className="ph ph-pencil-simple text-[12px]"></i>
                               </button>
                           </React.Fragment>
                        )}
                      </div>
                      
                      {showOrderCost && !o.isCancelled && o.type !== 'refund' && <div className="mt-3 bg-emerald-50 border border-emerald-100 px-3 py-1.5 rounded-lg text-emerald-700 w-full flex justify-between items-center"><span className="text-[10px] font-black uppercase tracking-widest">Net Profit</span><span className="font-mono font-black text-sm">${(o.total - o.tax - (o.rounding || 0) - (o.totalCost || 0)).toFixed(2)}</span></div>}
                    </div>
                  </div>
                </div>
              ))}
              <PaginationControls currentPage={ordersPage} setPage={setOrdersPage} perPage={ordersPerPage} setPerPage={setOrdersPerPage} totalItems={filteredOrders.length} options={[10, 20]} />
            </div>
          ) : activeCategory === 'Reports' ? (
            <div className="space-y-6 w-full max-w-5xl mx-auto overflow-x-hidden">
               <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4 border-b border-slate-200 pb-4">
                 <div className="flex gap-3">
                   <button onClick={() => setActiveReportTab('financial')} className={`px-6 py-2.5 rounded-full font-bold text-sm transition-all shadow-sm border ${activeReportTab === 'financial' ? 'bg-brand-brown text-white border-brand-brown' : 'bg-white text-slate-500 hover:bg-brand-cream border-slate-200'}`}>Financial Summary</button>
                   <button onClick={() => setActiveReportTab('sales')} className={`px-6 py-2.5 rounded-full font-bold text-sm transition-all shadow-sm border ${activeReportTab === 'sales' ? 'bg-brand-brown text-white border-brand-brown' : 'bg-white text-slate-500 hover:bg-brand-cream border-slate-200'}`}>Product Sales</button>
                 </div>
                 <div className="flex gap-2 w-full sm:w-auto shrink-0 items-center justify-end">
                   <div className="relative">
                     <input type="date" value={reportDateFilter} onChange={(e) => setReportDateFilter(e.target.value)} className="pl-4 pr-3 py-2 bg-slate-100 border-transparent rounded-full focus:bg-white focus:ring-2 focus:ring-brand-brown outline-none transition-all shadow-inner font-bold text-sm text-slate-600 cursor-pointer" title="Filter by date" />
                     {reportDateFilter && (
                       <button onClick={() => setReportDateFilter('')} className="absolute right-0 top-1/2 -translate-y-1/2 -translate-x-full text-slate-400 hover:text-red-500 mr-1"><i className="ph-fill ph-x-circle"></i></button>
                     )}
                   </div>
                 </div>
               </div>
               
               {activeReportTab === 'financial' ? (
                 <div className="flex flex-col gap-8">
                    {paginatedDailyStats.map(([date, data]) => {
                      const netRevenue = data.total - data.tax - (data.rounding || 0);
                      const totalProfit = netRevenue - data.cost - (data.stockLossCost || 0);
                      const profitMargin = netRevenue > 0 ? ((totalProfit / netRevenue) * 100).toFixed(1) : 0;
                      
                      const salesOrders = data.dailyOrders.filter(o => o.type !== 'refund');
                      const refundOrders = data.dailyOrders.filter(o => o.type === 'refund');
                      
                      return (
                      <div key={`fin-${date}`} className="bg-white p-8 rounded-[32px] shadow-sm border border-slate-100 flex flex-col hover:shadow-md transition-shadow relative group">
                        
                        <div className="flex justify-between items-start mb-8 pr-2">
                          <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Business Date</p>
                            <h4 className="text-2xl font-black text-slate-800 font-mono tracking-tighter">{date}</h4>
                          </div>
                          <div className="flex justify-start items-center gap-2">
                             <button onClick={() => setEmailModal({ isOpen: true, type: 'report', payload: { date, data }, emailInput: '' })} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Email Daily Summary">
                                <i className="ph ph-envelope-simple text-[24px]"></i>
                             </button>
                             <button onClick={() => handleDownloadPDF('report', [[date, data]])} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Download Daily Summary PDF">
                                <i className="ph ph-download-simple text-[24px]"></i>
                             </button>
                             <button onClick={() => handlePrint('report', [[date, data]])} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Print Daily Summary">
                                <i className="ph ph-printer text-[24px]"></i>
                             </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                          <div className="bg-brand-brown p-6 rounded-3xl text-white shadow-xl shadow-brand-brown/20 flex flex-col justify-center">
                            <p className="text-[10px] font-black text-brand-cream/80 uppercase tracking-widest mb-1">Total Sales Incl. Tax</p>
                            <span className="text-3xl font-black tracking-tighter font-mono">${data.grossWithTax.toFixed(2)}</span>
                          </div>
                          <div className="bg-emerald-600 p-6 rounded-3xl text-white shadow-xl shadow-emerald-600/20 flex flex-col justify-center">
                            <p className="text-[10px] font-black text-emerald-100 uppercase tracking-widest mb-1">Inventory Finance Sales</p>
                            <span className="text-3xl font-black tracking-tighter font-mono">${(data.taxableSales + data.nonTaxableSales).toFixed(2)}</span>
                          </div>
                          <div className="bg-slate-800 p-6 rounded-3xl text-white shadow-xl shadow-slate-800/20 flex flex-col justify-center relative">
                            <p className="text-[10px] font-black text-slate-300 uppercase tracking-widest mb-1">Estimated Profit</p>
                            <span className="text-3xl font-black tracking-tighter font-mono">${totalProfit.toFixed(2)}</span>
                            <span className="absolute top-4 right-4 text-xs font-bold text-emerald-400 bg-emerald-400/20 px-2 py-1 rounded-lg">Margin: {profitMargin}%</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
                          <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-100 text-center">
                            <p className="text-[10px] font-black text-emerald-600 uppercase mb-1">Taxable Sales</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-emerald-700">${data.taxableSales.toFixed(2)}</span>
                          </div>
                          <div className="bg-sky-50 p-4 rounded-2xl border border-sky-100 text-center">
                            <p className="text-[10px] font-black text-sky-600 uppercase mb-1">Non-Taxable Sales</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-sky-700">${data.nonTaxableSales.toFixed(2)}</span>
                          </div>
                          <div className="bg-amber-50 p-4 rounded-2xl border border-amber-100 text-center">
                            <p className="text-[10px] font-black text-amber-600 uppercase mb-1">HST Collected</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-amber-700">${data.tax.toFixed(2)}</span>
                          </div>
                          <div className="bg-red-50 p-4 rounded-2xl border border-red-100 text-center">
                            <p className="text-[10px] font-black text-red-400 uppercase mb-1">Refunds Incl. Tax</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-red-500">${(data.refundTotal || 0).toFixed(2)}</span>
                          </div>
                          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Sales Orders</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-slate-700">{data.count}</span>
                          </div>
                          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Voided</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-red-500">{data.voids}</span>
                          </div>
                          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Net Cost of Goods</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-slate-700">${data.cost.toFixed(2)}</span>
                          </div>
                          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-center">
                            <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Rounding</p>
                            <span className="text-xl font-black font-mono tracking-tighter text-slate-700">{data.rounding > 0 ? '+' : ''}${data.rounding.toFixed(2)}</span>
                          </div>
                        </div>

                        <div className="mb-8">
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2">Net Intake by Payment Method</p>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                             {Object.entries(data.payments).map(([method, amt]) => (
                               <div key={`pay-${method}`} className="flex flex-col p-4 bg-white border border-slate-100 rounded-2xl shadow-sm">
                                  <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">{method}</span>
                                  <span className="text-xl font-black font-mono tracking-tighter text-brand-brown">${amt.toFixed(2)}</span>
                               </div>
                             ))}
                          </div>
                        </div>

                        <div className="mt-2">
                          <h4 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2">Transaction Details</h4>
                          
                          <div className="space-y-6">
                            {/* Sales Orders Table */}
                            <div>
                              <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">A. Sales Orders</h5>
                              {salesOrders.length === 0 ? (
                                <div className="p-4 text-center border border-dashed border-slate-200 rounded-xl">
                                  <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">No sales orders for this date.</span>
                                </div>
                              ) : (
                                <div className="overflow-x-auto rounded-xl border border-slate-100">
                                  <table className="w-full text-sm text-left table-fixed">
                                    <thead className="bg-slate-50 text-slate-500 font-black text-[10px] uppercase tracking-widest">
                                      <tr>
                                        <th className="px-4 py-3 w-[28%]">Order ID</th>
                                        <th className="px-4 py-3 w-[22%]">Time</th>
                                        <th className="px-4 py-3 w-[18%]">Method</th>
                                        <th className="px-4 py-3 w-[18%] text-right">Total</th>
                                        <th className="px-4 py-3 w-[14%] text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {salesOrders.map(o => (
                                        <tr key={o.id} className={o.isCancelled ? 'opacity-50 line-through bg-slate-50/50' : 'hover:bg-slate-50/50'}>
                                          <td className="px-4 py-3 font-mono font-bold text-slate-700 truncate">
                                             {o.id} {o.isBackdated && ' (R)'}
                                             {o.transactionRef && <div className="text-[9px] text-slate-400 mt-0.5 truncate">Ref: {o.transactionRef}</div>}
                                          </td>
                                          <td className="px-4 py-3 font-bold text-slate-500 truncate">{new Date(o.createdAt).toLocaleTimeString('en-CA', {hour:'numeric', minute:'2-digit', hour12:true})}</td>
                                          <td className="px-4 py-3 font-bold text-slate-500 truncate">{o.paymentMethod || '-'}</td>
                                          <td className="px-4 py-3 text-right font-mono font-bold text-slate-800 truncate">${o.isCancelled ? '0.00' : o.total.toFixed(2)}</td>
                                          <td className="px-4 py-3 text-center">
                                            {o.isCancelled ? <span className="bg-red-100 text-red-600 px-2 py-0.5 rounded text-[10px] font-black uppercase">VOID</span> : <span className="bg-emerald-100 text-emerald-600 px-2 py-0.5 rounded text-[10px] font-black uppercase">PAID</span>}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                            
                            {/* Refund Orders Table */}
                            <div>
                              <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">B. Refund Orders</h5>
                              {refundOrders.length === 0 ? (
                                <div className="p-4 text-center border border-dashed border-slate-200 rounded-xl">
                                  <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">No refund orders for this date.</span>
                                </div>
                              ) : (
                                <div className="overflow-x-auto rounded-xl border border-slate-100">
                                  <table className="w-full text-sm text-left table-fixed">
                                    <thead className="bg-red-50 text-red-800 font-black text-[10px] uppercase tracking-widest">
                                      <tr>
                                        <th className="px-4 py-3 w-[28%]">Refund ID</th>
                                        <th className="px-4 py-3 w-[22%]">Time</th>
                                        <th className="px-4 py-3 w-[18%]">Method</th>
                                        <th className="px-4 py-3 w-[18%] text-right">Refund Total</th>
                                        <th className="px-4 py-3 w-[14%] text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {refundOrders.map(o => (
                                        <tr key={o.id} className={o.isCancelled ? 'opacity-50 line-through bg-slate-50/50' : 'bg-red-50/30 text-red-900 hover:bg-red-50/50'}>
                                          <td className="px-4 py-3 font-mono font-bold text-slate-700 truncate">
                                             {o.id}
                                             {o.transactionRef && <div className="text-[9px] text-slate-500 mt-0.5 font-normal truncate">Ref: {o.transactionRef}</div>}
                                          </td>
                                          <td className="px-4 py-3 font-bold text-slate-500 truncate">{new Date(o.createdAt).toLocaleTimeString('en-CA', {hour:'numeric', minute:'2-digit', hour12:true})}</td>
                                          <td className="px-4 py-3 font-bold text-slate-500 truncate">{o.paymentMethod || '-'}</td>
                                          <td className="px-4 py-3 text-right font-mono font-bold text-red-600 truncate">-${o.isCancelled ? '0.00' : o.total.toFixed(2)}</td>
                                          <td className="px-4 py-3 text-center">
                                            {o.isCancelled ? <span className="bg-red-200 text-red-800 px-2 py-0.5 rounded text-[10px] font-black uppercase">VOID</span> : <span className="bg-emerald-100 text-emerald-600 px-2 py-0.5 rounded text-[10px] font-black uppercase">PAID</span>}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>

                            {/* Stock Adjustment / Damaged Goods Table */}
                            <div>
                              <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">C. Stock Adjustments / Damaged Goods</h5>
                              {(data.stockAdjustments || []).length === 0 ? (
                                <div className="p-4 text-center border border-dashed border-slate-200 rounded-xl">
                                  <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">No stock adjustments for this date.</span>
                                </div>
                              ) : (
                                <div className="overflow-x-auto rounded-xl border border-red-100">
                                  <table className="w-full text-sm text-left table-fixed">
                                    <thead className="bg-red-50 text-red-800 font-black text-[10px] uppercase tracking-widest">
                                      <tr>
                                        <th className="px-4 py-3 w-[18%]">Time</th>
                                        <th className="px-4 py-3 w-[22%]">Code</th>
                                        <th className="px-4 py-3 w-[26%]">Product</th>
                                        <th className="px-4 py-3 w-[12%] text-right">Qty</th>
                                        <th className="px-4 py-3 w-[12%] text-right">Cost</th>
                                        <th className="px-4 py-3 w-[10%] text-center">Reason</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-red-50">
                                      {(data.stockAdjustments || []).map(adj => (
                                        <tr key={adj.id} className="hover:bg-red-50/40">
                                          <td className="px-4 py-3 font-bold text-slate-500 truncate">{new Date(adj.createdAt).toLocaleTimeString('en-CA', {hour:'numeric', minute:'2-digit', hour12:true})}</td>
                                          <td className="px-4 py-3 font-mono font-bold text-slate-700 truncate">{adj.code}</td>
                                          <td className="px-4 py-3 font-bold text-slate-700 truncate">{adj.name} {adj.spec && <span className="text-slate-400 font-normal">({adj.spec})</span>}{adj.note && <div className="text-[9px] text-slate-400 truncate mt-0.5">{adj.note}</div>}</td>
                                          <td className="px-4 py-3 text-right font-mono font-black text-red-500">-{adj.qty}</td>
                                          <td className="px-4 py-3 text-right font-mono font-black text-red-500">${(adj.totalCost || 0).toFixed(2)}</td>
                                          <td className="px-4 py-3 text-center"><span className="bg-red-100 text-red-600 px-2 py-0.5 rounded text-[10px] font-black uppercase">{adj.reason}</span></td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );})}
                    {paginatedDailyStats.length === 0 && (
                      <div className="py-24 text-center text-slate-300 font-bold border-2 border-dashed border-slate-200 rounded-[40px]">
                        No sales data available for selected criteria.
                      </div>
                    )}
                    <PaginationControls currentPage={reportsPage} setPage={setReportsPage} perPage={reportsPerPage} setPerPage={setReportsPerPage} totalItems={filteredDailyStats.length} options={[5, 10]} />
                 </div>
               ) : (
                 <div className="flex flex-col gap-8">
                    {paginatedDailyStats.map(([date, data]) => (
                      <div key={`sales-${date}`} className="bg-white p-8 rounded-[32px] shadow-sm border border-slate-100 flex flex-col relative group">
                        <div className="flex justify-between items-start mb-8">
                          <div>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Business Date</p>
                            <h4 className="text-2xl font-black text-slate-800 font-mono tracking-tighter">{date}</h4>
                          </div>
                          <div className="flex justify-start items-center gap-2">
                            <button onClick={() => setEmailModal({ isOpen: true, type: 'sales-report', payload: { date, data }, emailInput: '' })} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Email Sales Report">
                               <i className="ph ph-envelope-simple text-[24px]"></i>
                            </button>
                            <button onClick={() => handleDownloadPDF('sales-report', [[date, data]])} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Download Sales Report PDF">
                               <i className="ph ph-download-simple text-[24px]"></i>
                            </button>
                            <button onClick={() => handlePrint('sales-report', [[date, data]])} className="bg-slate-100 text-slate-600 p-3 rounded-2xl hover:bg-brand-brown hover:text-white transition-all shadow-sm flex items-center justify-center w-12 h-12" title="Print Sales Report">
                               <i className="ph ph-printer text-[24px]"></i>
                            </button>
                          </div>
                        </div>
                        <div className="overflow-x-auto rounded-xl border border-slate-100">
                          <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 text-slate-500 font-black text-[10px] uppercase tracking-widest">
                              <tr>
                                <th className="px-4 py-3 border-r border-slate-100">Code</th>
                                <th className="px-4 py-3 border-r border-slate-100">Product</th>
                                <th className="px-4 py-3 text-right">Net Qty Sold</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {Object.values(data.productsSold).sort((a, b) => b.qty - a.qty).map((item) => (
                                <tr key={`prod-${item.code}`} className="hover:bg-slate-50/50 transition-colors">
                                  <td className="px-4 py-3 font-mono font-bold text-slate-700 border-r border-slate-100">{item.code}</td>
                                  <td className="px-4 py-3 font-bold text-slate-800 border-r border-slate-100">{item.name} {item.spec && <span className="text-slate-400 font-normal ml-1">({item.spec})</span>}</td>
                                  <td className="px-4 py-3 text-right font-mono font-black text-brand-brown">{item.qty}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {Object.keys(data.productsSold).length === 0 && <div className="p-6 text-center font-bold text-slate-400">No products sold</div>}
                        </div>
                      </div>
                    ))}
                    {paginatedDailyStats.length === 0 && (
                      <div className="py-24 text-center text-slate-300 font-bold border-2 border-dashed border-slate-200 rounded-[40px]">No sales data available.</div>
                    )}
                    <PaginationControls currentPage={reportsPage} setPage={setReportsPage} perPage={reportsPerPage} setPerPage={setReportsPerPage} totalItems={filteredDailyStats.length} options={[5, 10]} />
                 </div>
               )}
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredProducts.length === 0 ? (
                <div className="col-span-full text-center py-20 text-slate-400 font-bold border-2 border-dashed border-slate-200 rounded-3xl">No products found.</div>
              ) : filteredProducts.map(p => (
                <div 
                  key={p.id} 
                  onClick={() => isRefundMode ? addToRefundCart(p) : addToCart(p)}
                  className={`bg-white rounded-2xl shadow-sm border p-4 cursor-pointer transition-all flex flex-col justify-between min-h-[140px] relative group ${!isRefundMode && p.inStock <= 0 ? 'opacity-50 grayscale cursor-not-allowed border-dashed border-slate-200' : isRefundMode ? 'hover:border-red-500 hover:shadow-xl hover:shadow-red-500/5 border-slate-100' : 'hover:border-brand-brown hover:shadow-xl hover:shadow-brand-brown/5 border-slate-100'} ${openMenuId === p.id ? 'z-50' : 'z-10 active:scale-95'}`}
                >
                  <button 
                    onClick={(e) => { 
                      e.stopPropagation(); 
                      setOpenMenuId(openMenuId === p.id ? null : p.id); 
                    }} 
                    className="absolute top-2 right-2 p-1.5 text-slate-300 hover:text-brand-brown transition-colors z-20"
                  >
                    <i className="ph ph-dots-three-vertical text-[22px]"></i>
                  </button>

                  {openMenuId === p.id && (
                    <React.Fragment>
                      <div className="fixed inset-0 z-40 cursor-default print:hidden" onClick={(e) => { e.stopPropagation(); setOpenMenuId(null); }} />
                      <div className="absolute top-10 right-2 w-44 bg-white rounded-xl shadow-2xl border border-slate-100 z-50 py-1 overflow-hidden print:hidden" onClick={(e) => e.stopPropagation()}>
                        <button onClick={(e) => { e.stopPropagation(); openEditModal(p); }} className="w-full text-left px-4 py-3 text-xs font-bold text-slate-600 hover:bg-brand-cream hover:text-brand-brown flex items-center gap-3 transition-colors">
                          <i className="ph ph-pencil-simple text-[16px]"></i> Edit Product
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); deleteProduct(p.id); }} className="w-full text-left px-4 py-3 text-xs font-bold text-red-500 hover:bg-red-50 flex items-center gap-3 transition-colors border-t border-slate-100">
                          <i className="ph ph-trash text-[16px]"></i> Delete Product
                        </button>
                      </div>
                    </React.Fragment>
                  )}

                  <div>
                    <p className="text-[10px] text-slate-400 font-black uppercase tracking-widest mb-1">#{p.code}</p>
                    <h3 className="text-sm font-bold text-slate-800 line-clamp-2 leading-snug">
                      {p.name}
                      {p.spec && <span className="text-slate-500 font-normal ml-1 block text-xs truncate">({p.spec})</span>}
                    </h3>
                  </div>
                  <div className="flex justify-between items-end mt-4">
                    <p className={`text-xl font-black font-mono tracking-tighter ${isRefundMode ? 'text-red-500' : 'text-brand-brown'}`}>${parseFloat(p.price || 0).toFixed(2)}</p>
                    <div className={`text-[10px] px-2.5 py-1 rounded-full font-black tracking-tighter ${p.inStock > 5 ? 'bg-slate-100 text-slate-500' : p.inStock > 0 ? 'bg-brand-cream text-brand-brown' : 'bg-red-50 text-red-500'}`}>
                      {p.inStock <= 0 ? 'STOCK: 0' : `STOCK: ${p.inStock}`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cart Sidebar */}
      <div className={`w-full md:w-96 shadow-[-10px_0_30px_rgba(0,0,0,0.03)] flex flex-col h-[50vh] md:h-screen z-20 print:hidden relative border-l flex-shrink-0 ${isRefundMode ? 'bg-red-50/20 border-red-200' : 'bg-white border-brand-cream/20'}`}>
        <div className={`p-6 border-b flex justify-between items-center ${isRefundMode ? 'bg-red-50 border-red-200' : 'bg-white border-brand-cream'}`}>
          <h2 className={`text-xl font-black flex items-center gap-3 ${isRefundMode ? 'text-red-600' : 'text-slate-900'}`}>
             {isRefundMode ? <i className="ph-fill ph-arrow-u-down-left"></i> : <i className="ph-fill ph-shopping-cart"></i>} 
             {isRefundMode ? 'Refund Cart' : 'Cart'}
          </h2>
          <span className={`text-xs font-black px-3 py-1 rounded-full ${isRefundMode ? 'bg-red-200 text-red-800' : 'bg-brand-cream text-brand-brown'}`}>
             {isRefundMode ? refundCart.reduce((a, b) => a + b.refundQty, 0) : cart.reduce((a, b) => a + b.qty, 0)} Items
          </span>
        </div>
        
        <div className={`flex-1 overflow-y-auto p-4 ${isRefundMode ? 'bg-white/50' : 'bg-[#fcfaf7]'}`}>
          {isRefundMode ? (
            refundCart.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-red-300/50 opacity-80">
                 <i className="ph ph-receipt text-[80px] mb-4"></i>
                 <p className="font-black text-sm uppercase tracking-widest">No items to refund</p>
              </div>
            ) : (
              <div className="space-y-3">
                {refundCart.map(item => (
                  <div key={`rcart-${item.id}`} className="bg-white p-4 rounded-2xl shadow-sm border border-red-100 flex flex-col animate-in fade-in slide-in-from-right-4 duration-300">
                    <div className="flex justify-between mb-2">
                      <h4 className="text-sm font-bold text-slate-700 leading-tight flex-1 pr-4">
                         {item.isQuickItem && <i className="ph-fill ph-lightning text-red-400 mr-1"></i>}
                         {item.name}
                         {item.spec && <span className="text-slate-400 font-normal ml-1">({item.spec})</span>}
                      </h4>
                      <button onClick={() => removeRefundItem(item.id)} className="text-slate-300 hover:text-red-500 transition-colors"><i className="ph ph-x-circle text-[20px]"></i></button>
                    </div>
                    <div className="flex justify-between items-center mb-3 text-xs text-slate-400">
                       <span>Orig: ${item.originalPrice.toFixed(2)}</span>
                       <div className="flex items-center gap-3 bg-red-50 rounded-xl px-2 py-1 ring-1 ring-red-100">
                         <button onClick={() => updateRefundItemQuantity(item.id, -1)} className="w-5 h-5 bg-white rounded-md flex items-center justify-center shadow-sm text-slate-600 hover:bg-red-100 transition-colors"><i className="ph ph-minus text-[10px]"></i></button>
                         <span className="text-xs font-black w-6 text-center font-mono cursor-pointer hover:text-red-500 hover:underline" onClick={() => { 
                             showPrompt("Set Quantity", `Enter refund qty for ${item.name}:`, item.refundQty, (val) => {
                                 const parsed = parseInt(val, 10);
                                 if (!isNaN(parsed) && parsed >= 0) updateRefundItemQuantity(item.id, 0, parsed);
                             });
                          }}>{item.refundQty}</span>
                         <button onClick={() => updateRefundItemQuantity(item.id, 1)} className="w-5 h-5 bg-white rounded-md flex items-center justify-center shadow-sm text-slate-600 hover:bg-red-100 transition-colors"><i className="ph ph-plus text-[10px]"></i></button>
                       </div>
                    </div>
                    <div className="pt-3 border-t border-dashed border-red-100 flex justify-between items-center gap-2">
                       <div className="flex-1 relative">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                          <input type="number" min="0" step="0.01" value={item.refundAmount} onFocus={e => e.target.select()} onChange={e => updateRefundItemAmount(item.id, e.target.value)} className="w-full pl-6 pr-2 py-1.5 bg-slate-50 border border-slate-200 rounded outline-none focus:ring-2 focus:ring-red-200 font-bold font-mono text-red-600 text-sm text-right" />
                       </div>
                       <label className="flex items-center gap-1.5 text-xs font-bold text-slate-500 cursor-pointer select-none whitespace-nowrap bg-slate-50 px-2 py-1.5 rounded border border-slate-200">
                         <input type="checkbox" checked={item.applyTax} onChange={() => toggleRefundItemTax(item.id)} className="w-3.5 h-3.5 accent-red-500" /> +Tax
                       </label>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-300 opacity-50">
                 <i className="ph ph-shopping-bag-open text-[80px] mb-4"></i>
                 <p className="font-black text-sm uppercase tracking-widest">Bag is empty</p>
              </div>
            ) : (
              <div className="space-y-3">
                {cart.map(item => (
                  <div key={`cart-${item.id}`} className="bg-white p-4 rounded-2xl shadow-sm border border-brand-cream flex flex-col animate-in fade-in slide-in-from-right-4 duration-300">
                    <div className="flex justify-between mb-3">
                      <h4 className="text-sm font-bold text-slate-700 leading-tight flex-1 pr-4">
                         {item.isQuickItem && <i className="ph-fill ph-lightning text-emerald-500 mr-1"></i>}
                         {item.name}
                         {item.spec && <span className="text-slate-400 font-normal ml-1">({item.spec})</span>}
                      </h4>
                      <button onClick={() => removeFromCart(item.id)} className="text-slate-300 hover:text-red-500 transition-colors"><i className="ph ph-x-circle text-[20px]"></i></button>
                    </div>
                    <div className="flex justify-between items-center">
                      <p className="text-brand-brown font-black text-lg font-mono tracking-tighter">${item.price.toFixed(2)}</p>
                      <div className="flex items-center gap-3 bg-slate-100 rounded-xl px-3 py-1.5 ring-1 ring-slate-200">
                        <button onClick={() => updateQuantity(item.id, -1)} className="w-6 h-6 bg-white rounded-lg flex items-center justify-center shadow-sm text-slate-600 hover:bg-brand-cream transition-colors"><i className="ph ph-minus text-[12px]"></i></button>
                        <span 
                           onClick={() => {
                              showPrompt("Set Quantity", `Enter exact quantity for ${item.name}:`, item.qty, (val) => {
                                  const parsed = parseInt(val, 10);
                                  if (!isNaN(parsed) && parsed >= 0) updateQuantity(item.id, 0, parsed);
                              });
                           }}
                           className="text-sm font-black w-8 text-center font-mono cursor-pointer hover:text-brand-brown hover:underline"
                           title="Click to set exact quantity"
                        >
                           {item.qty}
                        </span>
                        <button onClick={() => updateQuantity(item.id, 1)} className="w-6 h-6 bg-white rounded-lg flex items-center justify-center shadow-sm text-slate-600 hover:bg-brand-cream transition-colors"><i className="ph ph-plus text-[12px]"></i></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>

        <div className={`p-6 border-t space-y-4 ${isRefundMode ? 'bg-red-50 border-red-200' : 'bg-white border-brand-cream/50'}`}>
          <div className="space-y-2">
            {isRefundMode ? (
              <React.Fragment>
                <div className="flex justify-between text-xs font-bold text-slate-500 uppercase tracking-widest"><span>Refund Subtotal</span><span className="font-mono">${refundSubtotal.toFixed(2)}</span></div>
                <div className="flex justify-between text-xs font-bold text-slate-500 uppercase tracking-widest"><span>Tax Refund</span><span className="font-mono">+${refundTaxAmount.toFixed(2)}</span></div>
              </React.Fragment>
            ) : (
              <React.Fragment>
                <div className="flex justify-between text-xs font-bold text-slate-400 uppercase tracking-widest"><span>Subtotal</span><span className="font-mono">${cartSubtotal.toFixed(2)}</span></div>
                {comboDiscountAmount > 0 && <div className="flex justify-between text-xs font-bold text-emerald-600 uppercase tracking-widest"><span>Combo Discount</span><span className="font-mono">-${comboDiscountAmount.toFixed(2)}</span></div>}
                {cartDiscountAmount > 0 && <div className="flex justify-between text-xs font-bold text-amber-600 uppercase tracking-widest"><span>Discount</span><span className="font-mono">-${cartDiscountAmount.toFixed(2)}</span></div>}
                <div className="flex justify-between text-xs items-center font-bold text-slate-400 uppercase tracking-widest">
                  <span className="flex items-center gap-2"><input type="checkbox" checked={applyTax} onChange={(e) => setApplyTax(e.target.checked)} className="w-4 h-4 accent-brand-brown cursor-pointer"/> Tax (13%)</span>
                  <span className="font-mono">+${taxAmount.toFixed(2)}</span>
                </div>
              </React.Fragment>
            )}
          </div>
          <div className={`flex justify-between items-end border-t pt-4 ${isRefundMode ? 'border-red-200' : 'border-brand-cream'}`}>
             <span className={`font-black uppercase text-sm tracking-widest ${isRefundMode ? 'text-red-800' : 'text-slate-900'}`}>{isRefundMode ? 'Total Refund' : 'Grand Total'}</span>
             <span className={`text-4xl font-black tracking-tighter font-mono ${isRefundMode ? 'text-red-600' : 'text-brand-brown'}`}>${isRefundMode ? refundTotal.toFixed(2) : cartFinalTotal.toFixed(2)}</span>
          </div>
          <div className="flex gap-3 pt-2">
            <button onClick={() => { showConfirm("Clear Items", "Clear all items in cart?", () => { isRefundMode ? clearRefundCart() : clearCart() }) }} className={`px-6 py-4 rounded-2xl font-bold transition-colors uppercase text-xs tracking-widest ${isRefundMode ? 'bg-white text-red-500 hover:bg-red-100 border border-red-200' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>Clear</button>
            {isRefundMode ? (
              <button onClick={() => { if(refundCart.length > 0) setShowRefundConfirmModal(true); }} disabled={refundCart.length === 0} className="flex-1 py-4 bg-red-600 text-white font-black rounded-2xl shadow-xl shadow-red-600/30 hover:bg-red-700 disabled:opacity-50 transition-all uppercase tracking-widest">Process Refund</button>
            ) : (
              <button onClick={handleCheckout} disabled={cart.length === 0} className="flex-1 py-4 bg-brand-brown text-white font-black rounded-2xl shadow-xl shadow-brand-brown/30 hover:bg-brand-brown/90 disabled:opacity-50 transition-all uppercase tracking-widest">Checkout</button>
            )}
          </div>
        </div>
      </div>

      <div id="print-area" className="hidden print:block font-mono w-full" style={{ boxSizing: 'border-box' }}>
        {printData?.type === 'receipt' || printData?.type === 'refund-receipt' ? (
          <div className="receipt-mode" style={{ lineHeight: '1.4' }}>
            <div className="text-center mb-3" style={{ lineHeight: '1.2' }}>
              <img src={LOGO_URL} alt="Logo" className="h-12 w-auto mx-auto mb-1 grayscale block" />
              {printData.type === 'refund-receipt' ? (
                 <h1 className="text-sm font-black uppercase tracking-tight m-0 p-0">REFUND RECEIPT</h1>
              ) : (
                 <h1 className="text-sm font-black uppercase tracking-tight m-0 p-0">The Stationery Village</h1>
              )}
              <p className="text-[9px] m-0 p-0 mt-1">8339 Kennedy Road, Unit 2506<br/>Markham, ON L3R 5T5</p>
            </div>
            <div className="text-[9px] space-y-0.5 mb-3 border-y border-black border-dashed py-1.5">
              <div className="flex justify-between"><span>{printData.type === 'refund-receipt' ? 'REFUND NO' : 'ORDER ID'}</span><span className="font-bold">#{printData.data.id}</span></div>
              <div className="flex justify-between"><span>DATE</span><span>{printData.data.timestamp}</span></div>
              <div className="flex justify-between"><span>METHOD</span><span className="font-bold uppercase">{printData.data.paymentMethod}</span></div>
              
              {printData.data.transactionRef && (
                 <div className="flex justify-between"><span>REF NO</span><span className="font-bold uppercase">{printData.data.transactionRef}</span></div>
              )}

              <div className="flex justify-between"><span>STATUS</span><span className="font-bold uppercase">{printData.data.isCancelled ? 'VOIDED' : printData.type === 'refund-receipt' ? 'REFUNDED' : 'PAID'}</span></div>
            </div>
            <table className="w-full text-[9px] mb-3">
              <thead>
                <tr className="border-b border-black">
                  <th className="text-left py-1">ITEM</th>
                  <th className="text-center w-[15%] py-1">QTY</th>
                  <th className="text-right w-[30%] py-1">{printData.type === 'refund-receipt' ? 'REFUND' : 'TOTAL'}</th>
                </tr>
              </thead>
              <tbody>
                {printData.data.items.map((it, i) => (
                  <tr key={`print-it-${i}`}><td className="py-1 pr-1">{it.name} {it.spec && `(${it.spec})`}</td><td className="text-center align-top py-1">{it.qty}</td><td className="text-right align-top py-1">${(it.qty * it.price).toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="text-[9px] space-y-0.5 pt-2 border-t border-black border-dashed">
              <div className="flex justify-between"><span>{printData.type === 'refund-receipt' ? 'Refund Subtotal:' : 'Subtotal:'}</span><span>${printData.data.subtotal.toFixed(2)}</span></div>
              {printData.data.comboDiscount > 0 && <div className="flex justify-between"><span>Combo Disc:</span><span>-${printData.data.comboDiscount.toFixed(2)}</span></div>}
              {printData.data.discount > 0 && <div className="flex justify-between"><span>Discount:</span><span>-${printData.data.discount.toFixed(2)}</span></div>}
              <div className="flex justify-between"><span>{printData.type === 'refund-receipt' ? 'Tax Refund (13%):' : 'Tax (13%):'}</span><span>${printData.data.tax.toFixed(2)}</span></div>
              {printData.data.rounding !== undefined && Math.abs(printData.data.rounding) > 0.001 && (
                 <div className="flex justify-between font-bold"><span>Rounding:</span><span>{printData.data.rounding > 0 ? '+' : ''}{printData.data.rounding.toFixed(2)}</span></div>
              )}
              <div className="flex justify-between font-bold text-xs pt-2 border-t border-black mt-1.5 mb-2"><span>{printData.type === 'refund-receipt' ? 'TOTAL REFUND:' : 'GRAND TOTAL:'}</span><span>CAD ${printData.data.total.toFixed(2)}</span></div>
              {printData.data.paymentMethod === 'Cash' && printData.data.amountTendered > 0 && printData.type !== 'refund-receipt' && (
                 <>
                    <div className="flex justify-between"><span>Tendered:</span><span>${printData.data.amountTendered.toFixed(2)}</span></div>
                    <div className="flex justify-between"><span>Change:</span><span>${(printData.data.amountTendered - printData.data.total).toFixed(2)}</span></div>
                 </>
              )}
            </div>
            
            <div className="text-[7px] text-left mt-4 pt-3 border-t border-black border-dashed" style={{ lineHeight: '1.3' }}>
              <strong>NO RETURNS OR EXCHANGES.</strong><br/>
              <strong>Exceptions:</strong> Items may only be returned if they are defective, damaged, or incorrect.<br/>
              <strong>Recalled Items:</strong> Can be returned to any store for a refund anytime.<br/>
              <strong>Exchange Policy:</strong> Defective items can be exchanged for the exact same item on the same or next day with a receipt.
            </div>

            <div className="text-center mt-4 text-[8px] italic font-bold tracking-widest uppercase">
              {printData.type === 'refund-receipt' ? 'Refund Processed' : 'Thank you for your purchase!'}
            </div>
          </div>
        ) : printData?.type === 'report' ? (
          <div className="max-w-4xl mx-auto p-8">
            <div className="text-center mb-10">
              <img src={LOGO_URL} className="h-24 w-auto mx-auto mb-4 grayscale" />
              <h1 className="text-3xl font-black uppercase tracking-tight">Financial Summary Report</h1>
              <p className="text-sm font-bold uppercase mt-2">The Stationery Village - {formatEnglishDateTime(new Date())}</p>
            </div>
            {printData.data.map(([date, stats]) => {
              const netRev = stats.total - stats.tax - (stats.rounding || 0);
              const prof = netRev - stats.cost;
              
              const salesOrders = stats.dailyOrders.filter(o => o.type !== 'refund');
              const refundOrders = stats.dailyOrders.filter(o => o.type === 'refund');
              
              return (
              <div key={`print-rep-${date}`} className="mb-12 border-b-4 border-black pb-8">
                <h2 className="text-2xl font-black mb-4 uppercase underline">Business Date: {date}</h2>
                <table className="w-full text-sm mb-6 border-collapse border border-black">
                   <tbody className="divide-y divide-black">
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Sales Orders</td><td className="p-3 text-right font-black text-lg">{stats.count}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Net Gross (After Refunds)</td><td className="p-3 text-right font-bold">${stats.subtotal.toFixed(2)}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Discounts</td><td className="p-3 text-right font-bold">-${stats.discount.toFixed(2)}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Taxable Sales</td><td className="p-3 text-right font-bold">${(stats.taxableSales || 0).toFixed(2)}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Non-Taxable Sales</td><td className="p-3 text-right font-bold">${(stats.nonTaxableSales || 0).toFixed(2)}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Net Tax Collected</td><td className="p-3 text-right font-bold">${stats.tax.toFixed(2)}</td></tr>
                     {Math.abs(stats.rounding) > 0.001 && (
                        <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Rounding Adjustments</td><td className="p-3 text-right font-bold">{stats.rounding > 0 ? '+' : ''}${stats.rounding.toFixed(2)}</td></tr>
                     )}
                     <tr className="border-y border-black"><td className="p-4 font-black text-xl uppercase tracking-widest border-r border-black">NET TOTAL COLLECTED</td><td className="p-4 text-right font-black text-2xl">CAD ${(stats.total).toFixed(2)}</td></tr>
                     <tr><td className="p-3 font-bold uppercase tracking-widest text-xs border-r border-black">Net Cost of Goods</td><td className="p-3 text-right font-bold">-${stats.cost.toFixed(2)}</td></tr>
                     <tr className="border-t border-black"><td className="p-4 font-black text-xl uppercase tracking-widest border-r border-black">EST. NET PROFIT</td><td className="p-4 text-right font-black text-2xl">CAD ${prof.toFixed(2)}</td></tr>
                   </tbody>
                </table>
                
                <h3 className="text-lg font-black uppercase mb-4 underline italic">Net Intake by Method</h3>
                <table className="w-full text-sm border-black border-collapse border mb-8">
                  <thead><tr className="border-b-2 border-black"><th className="py-2 px-3 border-r border-black text-left uppercase tracking-widest text-xs">Payment Method</th><th className="py-2 px-3 text-right uppercase tracking-widest text-xs">Amount</th></tr></thead>
                  <tbody className="divide-y divide-black">
                    {Object.entries(stats.payments).map(([m, a]) => (
                      <tr key={`print-pay-${m}`}><td className="py-3 px-3 font-bold border-r border-black">{m}</td><td className="py-3 px-3 text-right font-black text-lg">${a.toFixed(2)}</td></tr>
                    ))}
                  </tbody>
                </table>

                <div style={{ pageBreakBefore: 'always', breakBefore: 'page' }} className="pt-4">
                  <h3 className="text-lg font-black uppercase mb-2 underline italic">Transaction Details</h3>
                  
                  <h4 className="text-sm font-bold uppercase mt-4 mb-2">A. Sales Orders</h4>
                  {salesOrders.length === 0 ? (
                    <p className="text-xs mb-4">No sales orders for this date.</p>
                  ) : (
                    <table className="w-full text-xs border-black border-collapse border text-left table-fixed mb-6">
                      <thead>
                        <tr className="border-b-2 border-black">
                          <th className="p-2 border-r border-black w-[28%]">Order ID</th>
                          <th className="p-2 border-r border-black w-[22%]">Time</th>
                          <th className="p-2 border-r border-black w-[18%]">Method</th>
                          <th className="p-2 text-right border-r border-black w-[18%]">Total</th>
                          <th className="p-2 text-center w-[14%]">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {salesOrders.map(o => (
                          <tr key={`print-sale-${o.id}`}>
                            <td className="p-2 border-r border-black truncate">
                              {o.isCancelled ? <s>{o.id}</s> : o.id} {o.isBackdated && '(R)'}
                              {o.transactionRef && <div className="text-[9px] mt-0.5 font-normal truncate">Ref: {o.transactionRef}</div>}
                            </td>
                            <td className="p-2 border-r border-black truncate">{new Date(o.createdAt).toLocaleTimeString('en-CA', {hour:'numeric', minute:'2-digit', hour12:true})}</td>
                            <td className="p-2 border-r border-black truncate">{o.paymentMethod || '-'}</td>
                            <td className="p-2 text-right border-r border-black truncate">${o.isCancelled ? '0.00' : o.total.toFixed(2)}</td>
                            <td className="p-2 text-center font-bold">{o.isCancelled ? 'VOID' : 'PAID'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  <h4 className="text-sm font-bold uppercase mt-4 mb-2">B. Refund Orders</h4>
                  {refundOrders.length === 0 ? (
                    <p className="text-xs mb-4">No refund orders for this date.</p>
                  ) : (
                    <table className="w-full text-xs border-black border-collapse border text-left table-fixed mb-6">
                      <thead>
                        <tr className="border-b-2 border-black">
                          <th className="p-2 border-r border-black w-[28%]">Refund ID</th>
                          <th className="p-2 border-r border-black w-[22%]">Time</th>
                          <th className="p-2 border-r border-black w-[18%]">Method</th>
                          <th className="p-2 text-right border-r border-black w-[18%]">Refund Total</th>
                          <th className="p-2 text-center w-[14%]">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {refundOrders.map(o => (
                          <tr key={`print-ref-${o.id}`}>
                            <td className="p-2 border-r border-black truncate">
                              {o.isCancelled ? <s>{o.id}</s> : o.id}
                              {o.transactionRef && <div className="text-[9px] mt-0.5 font-normal truncate">Ref: {o.transactionRef}</div>}
                            </td>
                            <td className="p-2 border-r border-black truncate">{new Date(o.createdAt).toLocaleTimeString('en-CA', {hour:'numeric', minute:'2-digit', hour12:true})}</td>
                            <td className="p-2 border-r border-black truncate">{o.paymentMethod || '-'}</td>
                            <td className="p-2 text-right border-r border-black truncate">-${o.isCancelled ? '0.00' : o.total.toFixed(2)}</td>
                            <td className="p-2 text-center font-bold">{o.isCancelled ? 'VOID' : 'PAID'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

              </div>
            )})}
          </div>
        ) : printData?.type === 'sales-report' ? (
          <div className="max-w-4xl mx-auto p-8">
            <div className="text-center mb-10">
              <img src={LOGO_URL} className="h-24 w-auto mx-auto mb-4 grayscale" />
              <h1 className="text-3xl font-black uppercase tracking-tight">Daily Product Sales</h1>
              <p className="text-sm font-bold uppercase mt-2">The Stationery Village - {formatEnglishDateTime(new Date())}</p>
            </div>
            {printData.data.map(([date, stats]) => (
              <div key={`print-ps-${date}`} className="mb-12 border-b-4 border-black pb-8">
                <h2 className="text-2xl font-black mb-4 uppercase underline">Business Date: {date}</h2>
                <table className="w-full text-sm border-black border-collapse border text-left">
                  <thead>
                    <tr className="border-b-2 border-black">
                      <th className="p-2 border-r border-black uppercase tracking-widest text-xs">Code</th>
                      <th className="p-2 border-r border-black uppercase tracking-widest text-xs">Product</th>
                      <th className="p-2 text-right uppercase tracking-widest text-xs">Net Qty Sold</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black">
                    {Object.values(stats.productsSold).sort((a,b)=>b.qty-a.qty).map(item => (
                      <tr key={`print-psi-${item.code}`}>
                        <td className="p-2 border-r border-black font-mono font-bold">{item.code}</td>
                        <td className="p-2 border-r border-black">{item.name} {item.spec && `(${item.spec})`}</td>
                        <td className="p-2 text-right font-bold">{item.qty}</td>
                      </tr>
                    ))}
                    {Object.values(stats.productsSold).length === 0 && (
                      <tr><td colSpan="3" className="p-4 text-center">No products sold</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Custom Dialog Modal Handler */}
      {dialog.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[100] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
            <div className="bg-white rounded-[32px] p-8 max-w-sm w-full shadow-2xl scale-in-center border-t-8 border-brand-brown text-center">
                {dialog.type === 'alert' && <i className="ph-fill ph-info text-[40px] text-blue-500 mb-4 block mx-auto"></i>}
                {dialog.type === 'confirm' && <i className="ph-fill ph-question text-[40px] text-amber-500 mb-4 block mx-auto"></i>}
                {dialog.type === 'prompt' && <i className="ph-fill ph-keyboard text-[40px] text-brand-brown mb-4 block mx-auto"></i>}

                <h2 className="text-xl font-black mb-4 uppercase tracking-tighter text-slate-800">{dialog.title}</h2>
                <p className="text-sm font-bold text-slate-600 mb-6 whitespace-pre-line">{dialog.message}</p>

                {dialog.type === 'prompt' && (
                    <input
                        type="text"
                        defaultValue={dialog.defaultValue}
                        id="dialog-prompt-input"
                        onKeyDown={e => {
                            if (e.key === 'Enter') {
                                dialog.onConfirm(e.target.value);
                            }
                        }}
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold mb-6 text-center text-lg shadow-inner"
                    />
                )}

                <div className="flex gap-3">
                    {dialog.type !== 'alert' && (
                        <button onClick={dialog.onCancel} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200 transition-colors">
                            {dialog.cancelText}
                        </button>
                    )}
                    <button onClick={() => {
                        if (dialog.type === 'prompt') {
                            const val = document.getElementById('dialog-prompt-input')?.value || '';
                            dialog.onConfirm(val);
                        } else {
                            dialog.onConfirm();
                        }
                    }} className="flex-[2] py-4 bg-brand-brown text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all">
                        {dialog.confirmText}
                    </button>
                </div>
            </div>
        </div>
      )}

      {/* Refund Password Modal */}
      {showRefundPasswordModal && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[80] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-red-500">
             <i className="ph-fill ph-lock-key text-[40px] text-red-500 mb-4 block mx-auto"></i>
             <h2 className="text-xl font-black mb-6 uppercase tracking-tighter text-slate-800">Enter Admin PIN</h2>
             <input type="password" inputMode="numeric" autoFocus value={refundPasswordInput} onChange={e => setRefundPasswordInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && submitRefundPassword()} className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-500/50 font-black text-center text-2xl tracking-[0.5em] mb-6 text-red-600" placeholder="****" />
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200">Cancel</button>
               <button onClick={submitRefundPassword} className="flex-1 py-4 bg-red-600 text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-red-600/30 hover:bg-red-700">Confirm</button>
             </div>
          </div>
        </div>
      )}

      {/* Refund Confirmation Modal */}
      {showRefundConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/80 flex items-center justify-center z-50 p-4 backdrop-blur-md animate-in fade-in duration-300 print:hidden">
          <div className="bg-white rounded-[40px] p-10 max-w-md w-full text-center shadow-2xl scale-in-center border-t-8 border-red-600 max-h-[90vh] overflow-y-auto">
             <h2 className="text-3xl font-black mb-2 text-slate-900 uppercase tracking-tighter">Confirm Refund</h2>
             <p className="text-slate-400 mb-6 font-black text-xs uppercase tracking-[0.2em]">Select Refund Method</p>
             
             <div className="bg-red-50 py-6 px-4 rounded-[32px] mb-6 border border-red-100 space-y-2">
                <div className="flex justify-between text-sm font-bold text-slate-500"><span>Refund Subtotal:</span><span>${refundSubtotal.toFixed(2)}</span></div>
                <div className="flex justify-between text-sm font-bold text-slate-500"><span>Tax Refund:</span><span>${refundTaxAmount.toFixed(2)}</span></div>
                {Math.abs(displayedRefundRounding) > 0.001 && (
                    <div className="flex justify-between text-xs font-bold text-amber-500 pt-1"><span>Rounding:</span><span className="font-mono">{displayedRefundRounding > 0 ? '+' : ''}{displayedRefundRounding.toFixed(2)}</span></div>
                )}
                <div className="flex justify-between text-xl font-black text-red-600 pt-2 border-t border-red-200 mt-2"><span>Total Refund:</span><span className="font-mono">${displayedRefundTotal.toFixed(2)}</span></div>
             </div>

             <div className="grid grid-cols-2 gap-4 mb-4">
                {PAYMENT_METHODS.map(method => (
                  <button key={`refm-${method}`} onClick={() => setRefundMethod(method)} className={`group border-2 p-4 rounded-3xl transition-all flex flex-col items-center justify-center gap-2 active:scale-95 shadow-sm ${refundMethod === method ? 'bg-red-50 border-red-500 ring-4 ring-red-500/10' : 'bg-white border-slate-100 hover:border-red-300'}`}>
                    <i className={`ph-fill ph-${method === 'Cash' ? 'money' : method === 'E-Transfer' ? 'paper-plane-tilt' : 'credit-card'} text-[32px] transition-colors ${refundMethod === method ? 'text-red-500' : 'text-slate-300 group-hover:text-red-400'}`}></i>
                    <span className={`font-black text-[10px] uppercase tracking-[0.1em] ${refundMethod === method ? 'text-red-600' : 'text-slate-600'}`}>{method}</span>
                  </button>
                ))}
             </div>

             {refundMethod && refundMethod !== 'Cash' && (
                <div className="mb-6 text-left animate-in fade-in slide-in-from-top-2">
                   <label className="block text-[10px] font-black text-red-500 uppercase tracking-[0.1em] mb-2 pl-2">Transaction Ref No. (Required)</label>
                   <div className="relative">
                       <i className="ph-fill ph-receipt absolute left-4 top-1/2 -translate-y-1/2 text-red-300 text-lg"></i>
                       <input type="text" value={refundTransactionRef} onChange={e => setRefundTransactionRef(e.target.value)} onKeyDown={e => e.key === 'Enter' && !isProcessingRefund && processRefund()} className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-red-500/10 font-black font-mono text-sm text-slate-700" placeholder="e.g. 123456" />
                   </div>
                </div>
             )}
             
             <div className="flex flex-col gap-3">
               <button onClick={processRefund} disabled={!refundMethod || isProcessingRefund} className="w-full py-4 bg-red-600 text-white font-black rounded-2xl shadow-xl shadow-red-600/30 hover:bg-red-700 disabled:opacity-50 transition-all uppercase tracking-widest text-xs">{isProcessingRefund ? 'Processing...' : 'Confirm Refund'}</button>
               <button onClick={closeAllModals} className="w-full py-3 bg-slate-100 text-slate-500 font-bold hover:bg-slate-200 uppercase text-xs tracking-widest transition-colors rounded-xl">Cancel & Back</button>
             </div>
          </div>
        </div>
      )}

      {/* Normal Checkout Modal */}
      {showCheckoutModal && (
        <div className="fixed inset-0 bg-slate-900/80 flex items-center justify-center z-50 p-4 backdrop-blur-md animate-in fade-in duration-300 print:hidden">
          <div className="bg-white rounded-[40px] p-10 max-w-md w-full text-center shadow-2xl scale-in-center border-t-8 border-brand-brown max-h-[90vh] overflow-y-auto">
            {checkoutStep === 'select-method' ? (
              <React.Fragment>
                <h2 className="text-3xl font-black mb-2 text-slate-900 uppercase tracking-tighter">Checkout</h2>
                <p className="text-slate-400 mb-6 font-black text-xs uppercase tracking-[0.2em]">Total to collect</p>
                <div className="bg-brand-cream/20 py-8 rounded-[32px] mb-6 border border-brand-cream">
                   <span className="text-6xl font-black text-brand-brown tracking-tighter font-mono">CAD ${checkoutTotal.toFixed(2)}</span>
                </div>

                <div className="mb-6 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left">
                  <label className="flex items-center gap-3 cursor-pointer select-none">
                    <input type="checkbox" checked={isBackdated} onChange={(e) => {
                        setIsBackdated(e.target.checked);
                        if (e.target.checked && !customDateTime) {
                            const tzOffset = (new Date()).getTimezoneOffset() * 60000;
                            const localISOTime = (new Date(Date.now() - tzOffset)).toISOString().slice(0, 16);
                            setCustomDateTime(localISOTime);
                        }
                    }} className="w-5 h-5 accent-brand-brown rounded" />
                    <div>
                       <p className="text-sm font-black text-slate-700 uppercase tracking-widest">Retroactive Order</p>
                       <p className="text-[10px] font-bold text-slate-400 mt-0.5">Will deduct stock and appear in reports by selected business date.</p>
                    </div>
                  </label>
                  {isBackdated && (
                    <div className="mt-4 pt-4 border-t border-slate-200 animate-in fade-in slide-in-from-top-2">
                       <label className="block text-[10px] font-black text-brand-brown uppercase tracking-widest mb-2">Custom Date & Time</label>
                       <input type="datetime-local" value={customDateTime} onChange={(e) => setCustomDateTime(e.target.value)} className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono text-sm text-slate-700" />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4 mb-8">
                   {PAYMENT_METHODS.map(method => (
                     <button key={`chkm-${method}`} onClick={() => {
                         setSelectedMethod(method);
                         if (method === 'Cash') {
                             setCheckoutStep('cash-calc');
                         } else {
                             setTransactionRef('');
                             setCheckoutStep('transaction-ref'); 
                         }
                     }} className="group bg-white border-2 border-slate-100 p-5 rounded-3xl hover:border-brand-brown hover:bg-brand-cream transition-all flex flex-col items-center justify-center gap-2 active:scale-95 shadow-sm">
                       <i className={`ph-fill ph-${method === 'Cash' ? 'money' : method === 'E-Transfer' ? 'paper-plane-tilt' : 'credit-card'} text-[32px] text-slate-300 group-hover:text-brand-brown transition-colors`}></i>
                       <span className="font-black text-[10px] text-slate-600 uppercase tracking-[0.1em] group-hover:text-brand-brown">{method}</span>
                     </button>
                   ))}
                </div>
                <button onClick={closeAllModals} className="w-full py-4 text-slate-400 font-bold hover:text-slate-600 uppercase text-xs tracking-widest transition-colors">Go Back to Cart</button>
              </React.Fragment>
            ) : checkoutStep === 'transaction-ref' ? (
              <React.Fragment>
                 <h2 className="text-3xl font-black mb-2 text-slate-900 uppercase tracking-tighter">{selectedMethod} Payment</h2>
                 <div className="bg-brand-cream/20 py-6 rounded-[32px] mb-6 border border-brand-cream">
                    <p className="text-slate-400 font-black text-[10px] uppercase tracking-[0.2em] mb-1">Total to collect</p>
                    <span className="text-5xl font-black text-brand-brown tracking-tighter font-mono">CAD ${checkoutTotal.toFixed(2)}</span>
                 </div>
                 
                 <div className="mb-8 text-left">
                     <label className="block text-[10px] font-black text-brand-brown uppercase tracking-[0.1em] mb-2 pl-2">Transaction Ref No. (Required)</label>
                     <div className="relative">
                         <i className="ph-fill ph-receipt absolute left-4 top-1/2 -translate-y-1/2 text-brand-brown/50 text-lg"></i>
                         <input 
                            type="text" 
                            autoFocus 
                            value={transactionRef} 
                            onChange={e => setTransactionRef(e.target.value)} 
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    if (!transactionRef.trim()) return showNotification("⚠️ Please enter Transaction Ref No.");
                                    if (!isProcessingCheckout) completeCheckout(selectedMethod, null, 0, transactionRef);
                                }
                            }}
                            className="w-full pl-12 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-brand-brown/20 font-black text-xl text-slate-700 font-mono" 
                            placeholder="e.g. 123456" 
                         />
                     </div>
                 </div>
                 
                 <div className="flex flex-col gap-3">
                     <button onClick={() => {
                         if (!transactionRef.trim()) {
                             return showNotification("⚠️ Please enter Transaction Ref No.");
                         }
                         if (!isProcessingCheckout) completeCheckout(selectedMethod, null, 0, transactionRef);
                     }} disabled={isProcessingCheckout} className="w-full py-4 bg-brand-brown text-white font-black rounded-2xl shadow-xl shadow-brand-brown/30 hover:bg-brand-brown/90 disabled:opacity-50 transition-all uppercase tracking-widest text-xs">{isProcessingCheckout ? 'Processing...' : 'Complete Sale'}</button>
                     
                     <div className="flex gap-2 w-full">
                         <button onClick={() => setCheckoutStep('select-method')} className="flex-1 py-3 bg-slate-100 text-slate-500 font-bold rounded-xl hover:bg-slate-200 uppercase tracking-widest text-xs transition-colors" title="Go back if card declined">Cancel & Back</button>
                         <button onClick={() => completeCheckout(selectedMethod, null, 0, '')} disabled={isProcessingCheckout} className="flex-1 py-3 bg-brand-cream/50 disabled:opacity-50 text-brand-brown font-bold rounded-xl border border-brand-brown/20 hover:bg-brand-cream transition-all uppercase tracking-widest text-xs" title="Complete without ref no (Admin Override)">Skip Ref</button>
                     </div>
                 </div>
              </React.Fragment>
            ) : checkoutStep === 'cash-calc' && (
              <React.Fragment>
                {(() => {
                    const cashTotal = Math.round(checkoutTotal * 20) / 20;
                    const roundingDiff = cashTotal - checkoutTotal;
                    const received = parseFloat(amountReceived) || 0;
                    const changeDue = received >= cashTotal ? received - cashTotal : 0;
                    const shortcuts = getCashShortcuts(cashTotal);
                    
                    return (
                      <React.Fragment>
                         <h2 className="text-3xl font-black mb-2 text-slate-900 uppercase tracking-tighter">Cash Payment</h2>
                         <div className="bg-brand-cream/20 py-6 rounded-[32px] mb-6 border border-brand-cream">
                            <p className="text-slate-400 font-black text-[10px] uppercase tracking-[0.2em] mb-1">Cash Total (Rounded)</p>
                            <span className="text-5xl font-black text-brand-brown tracking-tighter font-mono">CAD ${cashTotal.toFixed(2)}</span>
                            {Math.abs(roundingDiff) > 0.001 && (
                                <p className="text-slate-400 text-[10px] font-bold mt-1">Exact: ${checkoutTotal.toFixed(2)} (Rounding: {roundingDiff > 0 ? '+' : ''}{roundingDiff.toFixed(2)})</p>
                            )}
                         </div>

                         <div className="flex gap-2 mb-4 justify-center flex-wrap">
                             {shortcuts.map(amt => (
                                 <button 
                                     key={`sc-${amt}`} 
                                     onClick={() => setAmountReceived(amt.toString())} 
                                     className="px-4 py-2 bg-brand-cream/50 text-brand-brown font-black rounded-xl hover:bg-brand-brown hover:text-white transition-colors border border-brand-brown/20 text-sm"
                                 >
                                     {amt === cashTotal ? 'Exact' : `$${amt}`}
                                 </button>
                             ))}
                         </div>
                         
                         <div className="mb-6 text-left">
                             <label className="block text-[10px] font-black text-slate-400 uppercase tracking-[0.1em] mb-2 pl-2">Amount Tendered</label>
                             <div className="relative">
                                 <span className="absolute left-4 top-1/2 -translate-y-1/2 font-black text-slate-400 text-lg">$</span>
                                 <input 
                                    type="number" 
                                    min="0"
                                    step="0.01"
                                    autoFocus 
                                    onFocus={e => e.target.select()} 
                                    value={amountReceived} 
                                    onChange={e => setAmountReceived(e.target.value)} 
                                    className="w-full pl-10 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-4 focus:ring-brand-brown/10 font-black text-xl text-brand-brown font-mono" 
                                    placeholder="0.00" 
                                 />
                             </div>
                         </div>
                         
                         {received >= cashTotal && (
                             <div className="mb-8 p-4 bg-emerald-50 rounded-2xl border border-emerald-100 flex justify-between items-center animate-in fade-in slide-in-from-bottom-4">
                                 <span className="text-xs font-black text-emerald-600 uppercase tracking-widest">Change Due</span>
                                 <span className="text-3xl font-black text-emerald-600 font-mono">${changeDue.toFixed(2)}</span>
                             </div>
                         )}
                         
                         <div className="flex flex-col gap-3">
                             <button onClick={() => completeCheckout('Cash', cashTotal, received)} disabled={isProcessingCheckout || amountReceived === '' || received < cashTotal} className="w-full py-4 bg-brand-brown text-white font-black rounded-2xl shadow-xl shadow-brand-brown/30 hover:bg-brand-brown/90 disabled:opacity-50 transition-all uppercase tracking-widest text-xs">{isProcessingCheckout ? 'Processing...' : 'Complete Sale'}</button>
                             <button onClick={() => { setCheckoutStep('select-method'); setAmountReceived(''); }} className="w-full py-3 bg-slate-100 text-slate-500 font-bold rounded-xl hover:bg-slate-200 uppercase tracking-widest text-xs transition-colors">Cancel & Back</button>
                         </div>
                      </React.Fragment>
                    );
                })()}
              </React.Fragment>
            )}
          </div>
        </div>
      )}

      {/* Edit Transaction Ref Modal */}
      {editRefModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[80] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-brand-brown">
             <i className="ph-fill ph-receipt text-[40px] text-brand-brown mb-4 block mx-auto"></i>
             <h2 className="text-xl font-black mb-2 uppercase tracking-tighter text-slate-800">Edit Reference No.</h2>
             <p className="text-xs font-bold text-slate-400 mb-6 uppercase tracking-widest">Order #{editRefModal.orderId}</p>
             
             <input 
                type="text" 
                autoFocus 
                value={editRefModal.refInput} 
                onChange={e => setEditRefModal(prev => ({...prev, refInput: e.target.value}))} 
                onKeyDown={e => e.key === 'Enter' && handleSaveTransactionRef()} 
                className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black text-center text-lg tracking-widest mb-6 text-slate-700 font-mono" 
                placeholder="Enter Ref No..." 
             />
             
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200">Cancel</button>
               <button onClick={handleSaveTransactionRef} className="flex-1 py-4 bg-brand-brown text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90">Save</button>
             </div>
          </div>
        </div>
      )}

      {/* Security PIN Check Modal */}
      {pinModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[80] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-brand-brown">
             <i className="ph-fill ph-lock-key text-[40px] text-brand-brown mb-4 block mx-auto"></i>
             <h2 className="text-xl font-black mb-6 uppercase tracking-tighter text-slate-800">Enter Admin PIN</h2>
             <input type="password" inputMode="numeric" autoFocus value={pinInput} onChange={e => setPinInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && submitPin()} className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black text-center text-2xl tracking-[0.5em] mb-6 text-brand-brown" placeholder="****" maxLength={4} />
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200">Cancel</button>
               <button onClick={submitPin} className="flex-1 py-4 bg-brand-brown text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90">Confirm</button>
             </div>
          </div>
        </div>
      )}

      {/* Change Security PIN Modal */}
      {changePinModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[90] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-brand-brown">
             <h2 className="text-xl font-black mb-6 uppercase tracking-tighter text-slate-800">Set New PIN</h2>
             <div className="space-y-4 mb-6">
               <input type="password" inputMode="numeric" autoFocus value={changePinModal.newPin} onChange={e => setChangePinModal({...changePinModal, newPin: e.target.value})} className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black text-center text-xl tracking-[0.5em] text-brand-brown" placeholder="New PIN (4 digits)" maxLength={4} />
               <input type="password" inputMode="numeric" value={changePinModal.confirmPin} onChange={e => setChangePinModal({...changePinModal, confirmPin: e.target.value})} onKeyDown={e => e.key === 'Enter' && saveNewPin()} className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black text-center text-xl tracking-[0.5em] text-brand-brown" placeholder="Confirm PIN" maxLength={4} />
             </div>
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200">Cancel</button>
               <button onClick={saveNewPin} className="flex-1 py-4 bg-brand-brown text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90">Save</button>
             </div>
          </div>
        </div>
      )}

      {/* Generalized Email Modal */}
      {emailModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[90] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-brand-brown">
             <i className="ph-fill ph-envelope-simple text-[40px] text-brand-brown mb-4 block mx-auto"></i>
             <h2 className="text-xl font-black mb-2 uppercase tracking-tighter text-slate-800">Email Document</h2>
             <p className="text-xs font-bold text-slate-400 mb-6 uppercase tracking-widest">
                {emailModal.type === 'receipt' ? `Order ID #${emailModal.payload?.id}` : `Report Date: ${emailModal.payload?.date}`}
             </p>
             
             <input 
                type="email" 
                autoFocus 
                value={emailModal.emailInput} 
                onChange={e => setEmailModal({...emailModal, emailInput: e.target.value})} 
                onKeyDown={e => e.key === 'Enter' && handleSendEmailSubmit()} 
                className="w-full px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold text-center text-lg mb-6 text-brand-brown" 
                placeholder="example@mail.com" 
             />
             
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase text-xs hover:bg-slate-200 transition-colors">Cancel</button>
               <button onClick={handleSendEmailSubmit} className="flex-1 py-4 bg-brand-brown text-white rounded-xl font-black uppercase text-xs shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all">Send</button>
             </div>
          </div>
        </div>
      )}

      {/* Unknown Barcode Prompt Modal */}
      {unknownBarcode && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[70] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-sm w-full text-center shadow-2xl scale-in-center border-t-8 border-amber-500">
             <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-6">
                <i className="ph-fill ph-barcode text-[40px] text-amber-500"></i>
             </div>
             <h2 className="text-xl font-black mb-2 uppercase tracking-tighter">Unknown Barcode</h2>
             <p className="text-slate-500 mb-8 font-bold font-mono tracking-widest bg-slate-50 py-2 rounded-lg">{unknownBarcode}</p>
             <p className="text-sm font-bold text-slate-500 mb-8">This barcode is not in the system. Would you like to add it as a new product?</p>
             <div className="flex gap-3">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-xl font-bold uppercase tracking-widest text-xs hover:bg-slate-200 transition-colors">Cancel</button>
               <button onClick={() => {
                   setNewProductModal({ isOpen: true, code: unknownBarcode, name: '', spec: '', price: '', cost: '', inStock: '' });
                   setUnknownBarcode(null);
               }} className="flex-[2] py-4 bg-brand-brown text-white font-black rounded-xl shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all uppercase tracking-widest text-xs">Add Product</button>
             </div>
          </div>
        </div>
      )}

      {/* New Quick Item Form Modal */}
      {newQuickItemModal.isOpen && (
         <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[70] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
           <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border-t-8 border-brand-brown max-h-[90vh] overflow-y-auto scale-in-center">
             <h2 className="text-2xl font-black mb-6 text-brand-brown uppercase tracking-tighter">Add Quick Item</h2>
             <p className="text-xs text-slate-500 font-bold mb-6">Quick Items can be added to the cart instantly without tracking inventory or entering barcodes.</p>
             
             <div className="space-y-5">
               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Item Name *</label>
                  <input type="text" autoFocus value={newQuickItemModal.name} onChange={e => setNewQuickItemModal({...newQuickItemModal, name: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold" placeholder="e.g. Extra Packaging, Delivery Fee..." />
               </div>
               
               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Selling Price ($) *</label>
                  <input type="number" min="0" step="0.01" value={newQuickItemModal.price} onChange={e => setNewQuickItemModal({...newQuickItemModal, price: e.target.value})} onKeyDown={e => {
                      if (e.key === 'Enter') {
                          if (!newQuickItemModal.name || !newQuickItemModal.price) return showNotification("⚠️ Name and Price are required.");
                          setQuickItems(prev => [{ id: `qi_${Date.now()}`, name: newQuickItemModal.name, price: Math.max(0, parseFloat(newQuickItemModal.price) || 0), applyTax: newQuickItemModal.applyTax !== false }, ...prev]);
                          setNewQuickItemModal({...newQuickItemModal, isOpen: false});
                          showNotification("✅ Quick Item Added");
                      }
                  }} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black font-mono text-brand-brown" placeholder="0.00" />
               </div>

               <label className="flex items-center justify-between gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer select-none">
                  <div>
                    <span className="text-xs font-black text-slate-700 uppercase tracking-widest block">Apply Tax</span>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Charge 13% tax for this quick item</span>
                  </div>
                  <input type="checkbox" checked={newQuickItemModal.applyTax !== false} onChange={e => setNewQuickItemModal({...newQuickItemModal, applyTax: e.target.checked})} className="w-5 h-5 accent-brand-brown cursor-pointer" />
               </label>
             </div>

             <div className="flex gap-3 mt-8">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 rounded-xl font-bold uppercase tracking-widest text-xs text-slate-500 hover:bg-slate-200 transition-colors">Cancel</button>
               <button onClick={() => {
                  if (!newQuickItemModal.name || !newQuickItemModal.price) {
                     showNotification("⚠️ Name and Price are required.");
                     return;
                  }
                  setQuickItems(prev => [{
                     id: `qi_${Date.now()}`,
                     name: newQuickItemModal.name,
                     price: Math.max(0, parseFloat(newQuickItemModal.price) || 0),
                     applyTax: newQuickItemModal.applyTax !== false
                  }, ...prev]);
                  setNewQuickItemModal({...newQuickItemModal, isOpen: false});
                  showNotification("✅ Quick Item Added");
               }} className="flex-[2] py-4 bg-brand-brown text-white font-black rounded-xl shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all uppercase tracking-widest text-xs">Save Item</button>
             </div>
           </div>
         </div>
      )}

      {/* New Product Form Modal */}
      {newProductModal.isOpen && (
         <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[70] p-4 backdrop-blur-sm animate-in fade-in print:hidden">
           <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border-t-8 border-brand-brown max-h-[90vh] overflow-y-auto scale-in-center">
             <h2 className="text-2xl font-black mb-6 text-brand-brown uppercase tracking-tighter">Add New Product</h2>
             
             <div className="space-y-5">
               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">SKU / Barcode *</label>
                  <input type="text" value={newProductModal.code} onChange={e => setNewProductModal({...newProductModal, code: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" />
               </div>
               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Product Name *</label>
                  <input type="text" autoFocus value={newProductModal.name} onChange={e => setNewProductModal({...newProductModal, name: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold" placeholder="Enter product name..." />
               </div>
               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Specification / Options</label>
                  <input type="text" value={newProductModal.spec} onChange={e => setNewProductModal({...newProductModal, spec: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold" placeholder="e.g. Red, 0.5mm..." />
               </div>
               
               <div className="grid grid-cols-2 gap-4">
                 <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Selling Price ($) *</label>
                    <input type="number" min="0" step="0.01" value={newProductModal.price} onChange={e => setNewProductModal({...newProductModal, price: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black font-mono text-brand-brown" placeholder="0.00" />
                 </div>
                 <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Cost ($)</label>
                    <input type="number" min="0" step="0.01" value={newProductModal.cost} onChange={e => setNewProductModal({...newProductModal, cost: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" placeholder="0.00" />
                 </div>
               </div>

               <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Initial Stock</label>
                  <input type="number" min="0" value={newProductModal.inStock} onChange={e => setNewProductModal({...newProductModal, inStock: e.target.value})} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" placeholder="0" />
               </div>
             </div>

             <div className="flex gap-3 mt-8">
               <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 rounded-xl font-bold uppercase tracking-widest text-xs text-slate-500 hover:bg-slate-200 transition-colors">Cancel</button>
               <button onClick={() => {
                  if (!normalizeCode(newProductModal.code)) {
                     showNotification("⚠️ SKU or Barcode is required.");
                     return;
                  }
                  if (!newProductModal.name || !newProductModal.price) {
                     showNotification("⚠️ Name and Price are required.");
                     return;
                  }
                  if (barcodeExists(newProductModal.code)) {
                     showNotification("⚠️ Barcode already exists");
                     return;
                  }
                  const newProd = {
                     id: `prod_${Date.now()}`,
                     code: normalizeCode(newProductModal.code),
                     name: newProductModal.name, spec: newProductModal.spec || '',
                     price: Math.max(0, parseFloat(newProductModal.price) || 0),
                     cost: Math.max(0, parseFloat(newProductModal.cost) || 0),
                     inStock: Math.max(0, parseInt(newProductModal.inStock, 10) || 0),
                     bundleWith: '', bundleDiscount: 0
                  };
                  setProducts(prev => [newProd, ...prev]);
                  setNewProductModal({...newProductModal, isOpen: false});
                  showNotification("✅ Product Added & Ready");
               }} className="flex-[2] py-4 bg-brand-brown text-white font-black rounded-xl shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all uppercase tracking-widest text-xs">Save & Add</button>
             </div>
           </div>
         </div>
      )}


      {/* Stock Adjustment / Damaged Goods Modal */}
      {stockAdjustmentModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border-t-8 border-red-400 max-h-[90vh] overflow-y-auto scale-in-center">
            <h2 className="text-2xl font-black mb-2 text-slate-800 uppercase tracking-tighter flex items-center gap-2">
              <i className="ph-fill ph-warning text-red-500"></i> Stock Adjustment
            </h2>
            <p className="text-xs font-bold text-slate-400 mb-6">Use this for damaged goods, missing stock, or unsellable items. It will deduct stock and record the loss in Reports.</p>

            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Product *</label>
                <input
                  type="text"
                  value={stockAdjustmentSearch}
                  onChange={e => setStockAdjustmentSearch(e.target.value)}
                  className="w-full px-4 py-3 mb-2 bg-white border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-bold"
                  placeholder="Type SKU / barcode / product name..."
                />
                <select value={stockAdjustmentModal.productId} onChange={e => setStockAdjustmentModal(prev => ({...prev, productId: e.target.value}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-bold">
                  <option value="">Select product...</option>
                  {products.filter(p => {
                    const q = stockAdjustmentSearch.trim().toLowerCase();
                    if (!q) return true;
                    return String(p.code || '').toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q) || String(p.spec || '').toLowerCase().includes(q);
                  }).map(p => (
                    <option key={p.id} value={p.id}>{p.code} — {p.name} {p.spec ? `(${p.spec})` : ''} — Stock: {p.inStock || 0}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Quantity *</label>
                  <input type="number" min="1" value={stockAdjustmentModal.qty} onChange={e => setStockAdjustmentModal(prev => ({...prev, qty: e.target.value}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-black font-mono" placeholder="1" />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Business Date</label>
                  <input type="date" value={stockAdjustmentModal.businessDate} onChange={e => setStockAdjustmentModal(prev => ({...prev, businessDate: e.target.value}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-bold" />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Reason</label>
                <select value={stockAdjustmentModal.reason} onChange={e => setStockAdjustmentModal(prev => ({...prev, reason: e.target.value}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-bold">
                  <option value="Damaged">Damaged</option>
                  <option value="Expired / Unsellable">Expired / Unsellable</option>
                  <option value="Missing Stock">Missing Stock</option>
                  <option value="Manual Correction">Manual Correction</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Note</label>
                <textarea value={stockAdjustmentModal.note} onChange={e => setStockAdjustmentModal(prev => ({...prev, note: e.target.value}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-red-300 font-bold min-h-[90px]" placeholder="Optional note..." />
              </div>
            </div>

            <div className="flex gap-3 mt-8">
              <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 rounded-xl font-bold uppercase tracking-widest text-xs text-slate-500 hover:bg-slate-200 transition-colors">Cancel</button>
              <button onClick={handleSaveStockAdjustment} className="flex-[2] py-4 bg-red-500 text-white font-black rounded-xl shadow-lg shadow-red-500/20 hover:bg-red-600 transition-all uppercase tracking-widest text-xs">Deduct Stock</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Product Modal */}
      {editModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm print:hidden">
          <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border-t-8 border-brand-brown max-h-[90vh] overflow-y-auto scale-in-center">
            <h2 className="text-2xl font-black mb-6 text-brand-brown uppercase tracking-tighter">Edit Product</h2>
            
            <div className="space-y-4">
              <div>
                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">SKU / Barcode *</label>
                 <input type="text" value={editModal.draft.code} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, code: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" />
              </div>
              <div>
                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Product Name *</label>
                 <input type="text" autoFocus onFocus={e => e.target.select()} value={editModal.draft.name} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, name: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold" />
              </div>
              <div>
                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Specification / Options</label>
                 <input type="text" onFocus={e => e.target.select()} value={editModal.draft.spec} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, spec: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold" />
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Selling Price ($) *</label>
                   <input type="number" min="0" step="0.01" onFocus={e => e.target.select()} value={editModal.draft.price} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, price: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-black font-mono text-brand-brown" />
                </div>
                <div>
                   <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Cost ($)</label>
                   <input type="number" min="0" step="0.01" onFocus={e => e.target.select()} value={editModal.draft.cost} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, cost: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" />
                </div>
              </div>

              <div>
                 <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">Stock</label>
                 <input type="number" min="0" onFocus={e => e.target.select()} value={editModal.draft.inStock} onChange={e => setEditModal(prev => ({...prev, draft: {...prev.draft, inStock: e.target.value}}))} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono" />
              </div>
            </div>

            <div className="flex gap-3 mt-8">
              <button onClick={closeAllModals} className="flex-1 py-4 bg-slate-100 rounded-xl font-bold uppercase tracking-widest text-xs text-slate-500 hover:bg-slate-200 transition-colors">Cancel</button>
              <button onClick={handleSaveEdit} className="flex-[2] py-4 bg-brand-brown text-white font-black rounded-xl shadow-lg shadow-brand-brown/30 hover:bg-brand-brown/90 transition-all uppercase tracking-widest text-xs">Save Changes</button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Dashboard Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[70] p-4 backdrop-blur-sm print:hidden">
          <div className="bg-white rounded-[32px] w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] scale-in-center">
            <div className="p-6 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
              <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tighter flex items-center gap-3">
                 <i className="ph-fill ph-gear text-brand-brown"></i> System Settings
              </h2>
              <button onClick={closeAllModals} className="text-slate-400 hover:text-red-500 transition-colors bg-white rounded-full p-2 shadow-sm border border-slate-200">
                 <i className="ph-bold ph-x text-[20px]"></i>
              </button>
            </div>
            
            <div className="p-8 overflow-y-auto space-y-8 flex-1 bg-white">
               
               {/* Data Management Section */}
               <div>
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <i className="ph-fill ph-database"></i> Backup & Restore
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                     <button onClick={handleBackupSystem} className="p-6 border-2 border-slate-100 rounded-[24px] flex flex-col items-center justify-center gap-3 hover:border-brand-brown hover:bg-brand-cream transition-all text-slate-600 hover:text-brand-brown active:scale-95">
                        <i className="ph-fill ph-cloud-arrow-down text-[40px]"></i>
                        <div>
                           <span className="font-black text-sm block">Backup System</span>
                           <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Export JSON</span>
                        </div>
                     </button>
                     <label className="p-6 border-2 border-slate-100 rounded-[24px] flex flex-col items-center justify-center gap-3 hover:border-brand-brown hover:bg-brand-cream transition-all text-slate-600 hover:text-brand-brown cursor-pointer active:scale-95">
                        <i className="ph-fill ph-cloud-arrow-up text-[40px]"></i>
                        <div className="text-center">
                           <span className="font-black text-sm block">Restore System</span>
                           <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Import JSON</span>
                        </div>
                        <input type="file" accept=".json" className="hidden" onChange={handleRestoreSystem} />
                     </label>
                  </div>

                  <div className="mt-6 bg-slate-50 border border-slate-100 rounded-[24px] p-5">
                      <h4 className="text-xs font-bold text-slate-500 mb-3 flex justify-between items-center">
                          <span>Auto-Backups (Last 7 Days)</span>
                          <i className="ph-bold ph-clock-counter-clockwise text-slate-400"></i>
                      </h4>
                      <div className="flex flex-wrap gap-2">
                          {autoBackupsList.length === 0 ? <span className="text-xs text-slate-400 italic">No auto-backups yet. System auto-saves daily.</span> : autoBackupsList.map(entry => (
                              <button key={`${entry.source}-${entry.key}`} onClick={() => downloadAutoBackup(entry)} className="text-[10px] bg-white text-slate-600 px-3 py-2 rounded-lg hover:bg-brand-brown hover:text-white transition-colors border border-slate-200 font-bold shadow-sm flex items-center gap-1.5">
                                  <i className="ph-bold ph-download-simple"></i>
                                  {entry.label || entry.date}
                              </button>
                          ))}
                      </div>
                  </div>
               </div>

               {/* Cash Drawer & Print Settings Section */}
               <div>
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <i className="ph-fill ph-printer"></i> Hardware & Files
                  </h3>
                  
                  {/* Auto-Cash Drawer Toggle */}
                  <div className="w-full p-5 border-2 border-slate-100 rounded-[24px] flex items-center justify-between hover:border-brand-brown hover:bg-brand-cream transition-all group cursor-pointer mb-3" onClick={() => setEnableCashDrawer(!enableCashDrawer)}>
                     <div className="flex items-center gap-4">
                         <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center group-hover:bg-white group-hover:shadow-sm">
                            <i className="ph-fill ph-door-open text-[24px] text-slate-400 group-hover:text-brand-brown"></i>
                         </div>
                         <div className="text-left">
                            <span className="font-black text-sm block text-slate-800">Auto-Open Cash Drawer</span>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Pop cash drawer during cash checkout</span>
                         </div>
                     </div>
                     <div className={`w-12 h-6 rounded-full relative transition-colors ${enableCashDrawer ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                         <div className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-all ${enableCashDrawer ? 'left-7' : 'left-1'}`}></div>
                     </div>
                  </div>

                  {/* Save Path Directory Setting */}
                  <div className="w-full p-5 border-2 border-slate-100 rounded-[24px] flex flex-col gap-3 group">
                     <div className="flex items-center gap-4 mb-2">
                         <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center group-hover:bg-white group-hover:shadow-sm">
                            <i className="ph-fill ph-folder-open text-[24px] text-slate-400 group-hover:text-brand-brown"></i>
                         </div>
                         <div className="text-left">
                            <span className="font-black text-sm block text-slate-800">Data Save Location</span>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Custom directory for auto-receipts & backups</span>
                         </div>
                     </div>
                     <div className="flex flex-col sm:flex-row gap-2">
                       <input 
                          type="text" 
                          value={baseSavePath} 
                          onChange={e => setBaseSavePath(e.target.value)} 
                          placeholder="Leave blank for Default: ~/Documents/TSV_POS_System" 
                          className="flex-1 min-w-0 px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-brown/50 font-bold font-mono text-sm"
                       />
                       <button onClick={chooseBaseSavePath} className="shrink-0 px-4 py-3 bg-brand-brown text-white rounded-xl font-black uppercase tracking-widest text-[10px] hover:bg-brand-brown/90 transition-all">
                          Choose Location
                       </button>
                     </div>
                     <p className="text-[10px] text-slate-400">Leave blank to use the default `Documents` folder. The button requires Electron preload API; browser mode still uses downloads.</p>
                     <div className="mt-4 rounded-[20px] bg-slate-50 border border-slate-100 overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
                           <div>
                              <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Manual Download Save Locations</span>
                              <span className="text-[10px] font-bold text-slate-400">Current base: {displayBaseSavePath}</span>
                           </div>
                           <i className="ph-fill ph-folder-simple text-slate-300 text-[22px]"></i>
                        </div>
                        <div className="divide-y divide-slate-100">
                           {manualSaveLocations.map(item => (
                              <div key={item.label} className="px-4 py-3 grid grid-cols-1 sm:grid-cols-[190px_1fr] gap-1 sm:gap-3 items-start">
                                 <span className="text-[10px] font-black text-slate-600 uppercase tracking-widest">{item.label}</span>
                                 <span className="text-[11px] font-bold font-mono text-slate-500 break-all">{item.path}</span>
                              </div>
                           ))}
                        </div>
                     </div>
                  </div>
               </div>

               {/* Security Section */}
               <div>
                  <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <i className="ph-fill ph-shield-check"></i> Security
                  </h3>
                  <button onClick={() => setChangePinModal({ isOpen: true, newPin: '', confirmPin: '' })} className="w-full p-5 border-2 border-slate-100 rounded-[24px] flex items-center justify-between hover:border-brand-brown hover:bg-brand-cream transition-all text-slate-600 group active:scale-[0.98]">
                     <div className="flex items-center gap-4">
                         <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center group-hover:bg-white group-hover:shadow-sm">
                            <i className="ph-fill ph-lock-key text-[24px] text-slate-400 group-hover:text-brand-brown"></i>
                         </div>
                         <div className="text-left">
                            <span className="font-black text-sm block text-slate-800">Change Admin PIN</span>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Update Security Code</span>
                         </div>
                     </div>
                     <i className="ph-bold ph-caret-right text-slate-300"></i>
                  </button>
               </div>

               {/* Danger Zone Section */}
               <div className="pt-4 border-t border-dashed border-red-100">
                  <h3 className="text-[10px] font-black text-red-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <i className="ph-fill ph-warning-octagon"></i> Danger Zone
                  </h3>
                  <div className="space-y-3">
                     <button onClick={() => {
                        showConfirm("CRITICAL ACTION", "This will permanently clear all inventory.\n\nOrder records will NOT be deleted.", () => { executeResetDatabase(); }, closeDialog, "Clear Inventory", "Cancel");
                     }} className="w-full p-5 border-2 border-red-50 bg-white rounded-[24px] flex items-center justify-between hover:bg-red-50 hover:border-red-200 transition-all text-red-600 group active:scale-[0.98]">
                         <div className="flex items-center gap-4">
                             <div className="w-12 h-12 bg-red-50 rounded-xl flex items-center justify-center group-hover:bg-white group-hover:shadow-sm">
                                <i className="ph-fill ph-package text-[24px] text-red-400 group-hover:text-red-500"></i>
                             </div>
                             <div className="text-left">
                                <span className="font-black text-sm block">Clear All Products</span>
                                <span className="text-[10px] font-bold text-red-300 uppercase tracking-widest">Deletes all inventory</span>
                             </div>
                         </div>
                     </button>
                     <button onClick={() => {
                        showConfirm("CRITICAL ACTION", "This will PERMANENTLY delete all order history.\n\nProduct inventory will NOT be affected.", () => { executeOrderReset(); }, closeDialog, "Yes, Clear All", "Cancel");
                     }} className="w-full p-5 border-2 border-red-50 bg-white rounded-[24px] flex items-center justify-between hover:bg-red-50 hover:border-red-200 transition-all text-red-600 group active:scale-[0.98]">
                         <div className="flex items-center gap-4">
                             <div className="w-12 h-12 bg-red-50 rounded-xl flex items-center justify-center group-hover:bg-white group-hover:shadow-sm">
                                <i className="ph-fill ph-receipt text-[24px] text-red-400 group-hover:text-red-500"></i>
                             </div>
                             <div className="text-left">
                                <span className="font-black text-sm block">Clear All Orders</span>
                                <span className="text-[10px] font-bold text-red-300 uppercase tracking-widest">Deletes history & reports</span>
                             </div>
                         </div>
                     </button>
                     
                     <div className="mt-6 pt-4 border-t border-red-100 flex justify-between items-center">
                        <div className="text-left flex items-center gap-3">
                            <i className="ph-fill ph-warning text-red-500 text-[24px]"></i>
                            <div>
                                <span className="font-black text-sm block text-red-600">Factory Reset System</span>
                                <span className="text-[10px] font-bold text-red-400 uppercase tracking-widest">Completely wipe all data</span>
                            </div>
                        </div>
                        <button onClick={executeFullSystemReset} className="px-5 py-2.5 bg-red-50 text-red-600 rounded-xl flex items-center justify-center gap-2 border border-red-200 hover:bg-red-600 hover:text-white transition-all font-black text-xs uppercase tracking-widest active:scale-95 shadow-sm">
                            Execute Reset
                        </button>
                     </div>
                  </div>
               </div>
            </div>
          </div>
        </div>
      )}

      {notification && <div className="fixed bottom-8 left-8 bg-brand-brown text-white px-8 py-4 rounded-2xl shadow-2xl z-[100] font-bold animate-in slide-in-from-bottom-8 duration-500 ring-4 ring-brand-cream/50 print:hidden">{notification}</div>}
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);