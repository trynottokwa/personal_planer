import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
    initializeFirestore,
    getFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    doc,
    setDoc,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyDOI44H9dgG68D4V9XKcZZbNcV4OTEJzws",
    authDomain: "myfinanceplanner-3281e.firebaseapp.com",
    projectId: "myfinanceplanner-3281e",
    storageBucket: "myfinanceplanner-3281e.firebasestorage.app",
    messagingSenderId: "916823507546",
    appId: "1:916823507546:web:9c71858e0793a233e1ce63"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

let db;
try {
    db = initializeFirestore(app, {
        localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
        })
    });
} catch (err) {
    console.warn('Persistent cache недоступний, перехід на стандартний режим:', err);
    db = getFirestore(app);
}

const defaultState = {
    categories: [
        { id: 'cat_shift', name: 'Робоча зміна', color: '#34d399' },
        { id: 'cat_sport', name: 'Тренування / Зал', color: '#818cf8' },
        { id: 'cat_beauty', name: 'Краса / Догляд', color: '#f472b6' },
        { id: 'cat_bills', name: 'Обов’язкові платежі', color: '#fbbf24' },
        { id: 'cat_food', name: 'Їжа та напої', color: '#fb923c' },
        { id: 'cat_other', name: 'Інше / Особисте', color: '#38bdf8' }
    ],
    initialBalances: { card: 0, cash: 0, savings: 0 },
    transactions: [],
    bills: [],
    plans: [],
    shopping: [],
    lastModified: 0
};

export let state = structuredClone(defaultState);

let currentUser = null;
let unsubscribeSnapshot = null;
let isCloudSynced = false;
let maxKnownRecords = 0;
let statusCallback = null;

const MAX_LOCAL_BACKUPS = 5;

function countRecords(data) {
    return (data.transactions?.length || 0)
        + (data.bills?.length || 0)
        + (data.plans?.length || 0)
        + (data.shopping?.length || 0);
}

function getBackupStorageKey(uid) {
    return `personal_planer_backups_${uid}`;
}

function normalizeStateData(rawData = {}) {
    const base = structuredClone(defaultState);
    return {
        ...base,
        ...rawData,
        categories: Array.isArray(rawData.categories) && rawData.categories.length
            ? rawData.categories
            : base.categories,
        initialBalances: {
            ...base.initialBalances,
            ...(rawData.initialBalances || {})
        },
        transactions: Array.isArray(rawData.transactions) ? rawData.transactions : [],
        bills: Array.isArray(rawData.bills) ? rawData.bills : [],
        plans: Array.isArray(rawData.plans) ? rawData.plans : [],
        shopping: Array.isArray(rawData.shopping) ? rawData.shopping : [],
        lastModified: Number(rawData.lastModified) || 0
    };
}

function emitStatus(status, label) {
    if (statusCallback) statusCallback(status, label);
}

function saveLocalBackupSnapshot(data) {
    if (!currentUser) return;
    const recordsCount = countRecords(data);
    if (recordsCount === 0 && !data.initialBalances?.card && !data.initialBalances?.cash && !data.initialBalances?.savings) {
        return;
    }

    const key = getBackupStorageKey(currentUser.uid);
    const existing = getLocalBackups();
    const serialized = JSON.stringify(data);

    // Не дублюємо ідентичний зліпок поспіль
    if (existing.length > 0 && JSON.stringify(existing[0].data) === serialized) {
        return;
    }

    const snapshot = {
        savedAt: Date.now(),
        recordsCount,
        data: structuredClone(data)
    };

    const nextList = [snapshot, ...existing].slice(0, MAX_LOCAL_BACKUPS);
    try {
        localStorage.setItem(key, JSON.stringify(nextList));
    } catch (err) {
        // Якщо місце в localStorage обмежене — залишаємо лише 2 останні точки
        try {
            localStorage.setItem(key, JSON.stringify(nextList.slice(0, 2)));
        } catch (innerErr) {
            console.warn('Не вдалося зберегти локальний бекап:', innerErr);
        }
    }
}

export function getLocalBackups() {
    if (!currentUser) return [];
    try {
        const raw = localStorage.getItem(getBackupStorageKey(currentUser.uid));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export async function restoreLocalBackup(index) {
    const backups = getLocalBackups();
    const target = backups[index];
    if (!target || !target.data) return false;

    const restored = normalizeStateData(target.data);
    Object.assign(state, restored);
    await saveState({ forceReset: true });
    return true;
}

export function exportStateJSON() {
    return JSON.stringify({
        exportedAt: new Date().toISOString(),
        appVersion: '2.0',
        data: state
    }, null, 2);
}

export async function importStateJSON(jsonString) {
    const parsed = JSON.parse(jsonString);
    const rawData = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;

    if (!rawData || typeof rawData !== 'object' || !Array.isArray(rawData.transactions)) {
        throw new Error('Некоректний формат файлу резервної копії.');
    }

    const normalized = normalizeStateData(rawData);
    Object.assign(state, normalized);
    await saveState({ forceReset: true });
    return true;
}

export function isAppSynced() {
    return isCloudSynced;
}

export function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

export function loginUser(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
}

export function logoutUser() {
    isCloudSynced = false;
    maxKnownRecords = 0;
    return signOut(auth);
}

export async function saveState({ forceReset = false, allowEmpty = false } = {}) {
    if (!currentUser || !isCloudSynced) {
        console.warn('Запис заблоковано: очікується завершення синхронізації з хмарою.');
        return { ok: false, reason: 'not_synced' };
    }

    const currentCount = countRecords(state);

    // Запобіжник: блокуємо раптове обнулення без явного видалення або масове стирання за один виклик
    const isSuspiciousWipe = maxKnownRecords > 0 && currentCount === 0 && (!allowEmpty || maxKnownRecords > 1);
    if (!forceReset && isSuspiciousWipe) {
        console.error('Запобіжник даних: заблоковано спробу зберегти порожній стан поверх існуючих записів.');
        emitStatus('error', 'Запис заблоковано');
        return { ok: false, reason: 'empty_guard' };
    }

    state.lastModified = Date.now();
    maxKnownRecords = (forceReset || allowEmpty) ? currentCount : Math.max(maxKnownRecords, currentCount);

    saveLocalBackupSnapshot(state);
    emitStatus(navigator.onLine ? 'saving' : 'offline', navigator.onLine ? 'Збереження...' : 'Офлайн (у черзі)');

    try {
        await setDoc(doc(db, 'users', currentUser.uid), state);
        emitStatus('synced', 'Синхронізовано');
        return { ok: true };
    } catch (err) {
        console.error('Помилка збереження в хмару:', err);
        emitStatus(navigator.onLine ? 'error' : 'offline', navigator.onLine ? 'Помилка запису' : 'Офлайн (у черзі)');
        return { ok: false, reason: 'write_error' };
    }
}

export function initCloudSync(onAuthChange, onDataChange, onStatusChange) {
    statusCallback = onStatusChange || null;

    window.addEventListener('online', () => {
        if (currentUser && isCloudSynced) emitStatus('saving', 'Відновлення зв’язку...');
    });

    window.addEventListener('offline', () => {
        if (currentUser) emitStatus('offline', 'Офлайн-режим');
    });

    onAuthStateChanged(auth, (user) => {
        currentUser = user;
        isCloudSynced = false;
        maxKnownRecords = 0;

        if (unsubscribeSnapshot) {
            unsubscribeSnapshot();
            unsubscribeSnapshot = null;
        }

        if (!user) {
            Object.assign(state, structuredClone(defaultState));
            emitStatus('offline', 'Не авторизовано');
            onAuthChange(null);
            return;
        }

        emitStatus('loading', 'Завантаження...');
        onAuthChange(user);

        const userDocRef = doc(db, 'users', user.uid);
        unsubscribeSnapshot = onSnapshot(
            userDocRef,
            { includeMetadataChanges: true },
            (docSnap) => {
                const { fromCache, hasPendingWrites } = docSnap.metadata;

                if (docSnap.exists()) {
                    const incoming = normalizeStateData(docSnap.data());
                    const isFirstSync = !isCloudSynced;
                    const isExternalUpdate = incoming.lastModified !== state.lastModified;

                    if (isFirstSync || (!hasPendingWrites && isExternalUpdate)) {
                        Object.assign(state, incoming);
                        maxKnownRecords = countRecords(state);
                        isCloudSynced = true;
                        saveLocalBackupSnapshot(state);
                        onDataChange();
                    }

                    if (!navigator.onLine) {
                        emitStatus('offline', hasPendingWrites ? 'Офлайн (у черзі)' : 'Офлайн-режим');
                    } else if (hasPendingWrites) {
                        emitStatus('saving', 'Збереження...');
                    } else {
                        emitStatus('synced', 'Синхронізовано');
                    }
                } else if (!fromCache) {
                    // Документ справді відсутній на сервері (новий акаунт) — дозволяємо роботу без автоперезапису
                    Object.assign(state, structuredClone(defaultState));
                    isCloudSynced = true;
                    emitStatus('synced', 'Синхронізовано');
                    onDataChange();
                } else {
                    // Порожній локальний кеш без відповіді сервера (напр. перший вхід офлайн) — тримаємо блокування
                    emitStatus('offline', 'Очікування мережі...');
                }
            },
            (err) => {
                console.error('Помилка читання з хмари:', err);
                emitStatus('error', 'Помилка синхронізації');
            }
        );
    });
}

export function calculateBalances(yearMonth) {
    let card = roundMoney(state.initialBalances.card);
    let cash = roundMoney(state.initialBalances.cash);
    let savings = roundMoney(state.initialBalances.savings);
    let monthIncome = 0;
    let monthExpense = 0;

    state.transactions.forEach(tx => {
        const txDate = tx.date || '';
        const isCurrentMonth = txDate.startsWith(yearMonth);
        const amount = roundMoney(tx.amount);
        const extra = roundMoney(tx.extraCosts);

        if (tx.type === 'income') {
            const net = roundMoney(amount - extra);
            if (tx.wallet === 'card') card += net;
            if (tx.wallet === 'cash') cash += net;
            if (isCurrentMonth) {
                monthIncome += amount;
                monthExpense += extra;
            }
        } else if (tx.type === 'expense') {
            if (tx.wallet === 'card') card -= amount;
            if (tx.wallet === 'cash') cash -= amount;
            if (isCurrentMonth) monthExpense += amount;
        } else if (tx.type === 'transfer_to_savings') {
            if (tx.wallet === 'card') card -= amount;
            if (tx.wallet === 'cash') cash -= amount;
            savings += amount;
        } else if (tx.type === 'transfer_from_savings') {
            savings -= amount;
            if (tx.wallet === 'card') card += amount;
            if (tx.wallet === 'cash') cash += amount;
        } else if (tx.type === 'card_to_cash') {
            card -= amount;
            cash += amount;
        } else if (tx.type === 'cash_to_card') {
            cash -= amount;
            card += amount;
        }
    });

    state.bills.forEach(bill => {
        if (bill.paidMonths && bill.paidMonths.length > 0) {
            const billAmount = roundMoney(bill.amount);
            const totalPaid = roundMoney(billAmount * bill.paidMonths.length);
            if (bill.wallet === 'cash') cash -= totalPaid;
            else card -= totalPaid;

            if (bill.paidMonths.includes(yearMonth)) {
                monthExpense += billAmount;
            }
        }
    });

    return {
        card: roundMoney(card),
        cash: roundMoney(cash),
        savings: roundMoney(savings),
        netProfit: roundMoney(monthIncome - monthExpense)
    };
}