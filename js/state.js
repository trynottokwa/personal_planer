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

export function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

// Повертає реальний день оплати з урахуванням коротких місяців (28/29/30 днів)
export function getEffectiveDueDay(dueDay, year, monthIndex) {
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const parsed = Number(dueDay) || 1;
    return Math.min(Math.max(1, parsed), daysInMonth);
}

// Шукає транзакцію оплати конкретного регулярного платежу за обраний місяць
export function getBillPaymentTx(billId, yearMonth) {
    return state.transactions.find(
        tx => tx.billId === billId && tx.billMonth === yearMonth
    ) || null;
}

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
    const transactions = Array.isArray(rawData.transactions)
        ? rawData.transactions.filter(tx => tx && typeof tx === 'object').map(tx => ({ ...tx }))
        : [];
    const bills = Array.isArray(rawData.bills)
        ? rawData.bills.filter(b => b && typeof b === 'object').map(b => ({ ...b }))
        : [];
    const plans = Array.isArray(rawData.plans)
        ? rawData.plans.filter(p => p && typeof p === 'object').map(p => ({ ...p }))
        : [];
    const shopping = Array.isArray(rawData.shopping)
        ? rawData.shopping.filter(s => s && typeof s === 'object').map(s => ({ ...s }))
        : [];

    // Автоматична міграція старих оплат із paidMonths у фіксовані транзакції
    bills.forEach(bill => {
        if (Array.isArray(bill.paidMonths) && bill.paidMonths.length > 0) {
            bill.paidMonths.forEach(ym => {
                if (typeof ym !== 'string' || !/^\d{4}-\d{2}$/.test(ym)) return;
                const alreadyExists = transactions.some(
                    tx => tx.billId === bill.id && tx.billMonth === ym
                );
                if (!alreadyExists) {
                    const [y, m] = ym.split('-').map(Number);
                    const effDay = getEffectiveDueDay(bill.dueDay, y, m - 1);
                    const dateStr = `${ym}-${String(effDay).padStart(2, '0')}`;
                    let migratedId = Number(
                        `${String(bill.id).slice(-8)}${String(y).slice(-2)}${String(m).padStart(2, '0')}`
                    );
                    if (!Number.isFinite(migratedId)) migratedId = Date.now();
                    while (transactions.some(tx => tx.id === migratedId)) {
                        migratedId += 1;
                    }

                    transactions.unshift({
                        id: migratedId,
                        date: dateStr,
                        type: 'expense',
                        categoryId: bill.categoryId || 'cat_bills',
                        title: bill.title || 'Регулярний платіж',
                        amount: roundMoney(bill.amount),
                        wallet: bill.wallet === 'cash' ? 'cash' : 'card',
                        billId: bill.id,
                        billMonth: ym
                    });
                }
            });
            bill.paidMonths = [];
        }
    });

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
        transactions,
        bills,
        plans,
        shopping,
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
        appVersion: '2.1',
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
                    Object.assign(state, structuredClone(defaultState));
                    isCloudSynced = true;
                    emitStatus('synced', 'Синхронізовано');
                    onDataChange();
                } else {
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

// Усі баланси рахуються виключно зі стартових залишків та зафіксованих транзакцій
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

    return {
        card: roundMoney(card),
        cash: roundMoney(cash),
        savings: roundMoney(savings),
        netProfit: roundMoney(monthIncome - monthExpense)
    };
}