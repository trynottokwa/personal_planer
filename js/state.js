import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
    initializeFirestore,
    getFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    collection,
    doc,
    setDoc,
    deleteDoc,
    getDocs,
    writeBatch,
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

const SUBCOLLECTIONS = ['transactions', 'bills', 'plans', 'shopping', 'notes'];
const MAX_LOCAL_BACKUPS = 5;
const BATCH_LIMIT = 450;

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
    notes: [],
    lastModified: 0
};

export let state = structuredClone(defaultState);

let currentUser = null;
let unsubscribers = [];
let isCloudSynced = false;
let activeWrites = 0;
let migrationInProgress = false;
let statusCallback = null;
let dataChangeCallback = null;
let notifyTimer = null;
let backupTimer = null;
let lastGeneratedId = 0;

const pendingBySource = {
    root: false,
    transactions: false,
    bills: false,
    plans: false,
    shopping: false,
    notes: false
};

export function generateId() {
    const now = Date.now();
    lastGeneratedId = now > lastGeneratedId ? now : lastGeneratedId + 1;
    return lastGeneratedId;
}

export function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

export function getEffectiveDueDay(dueDay, year, monthIndex) {
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const parsed = Number(dueDay) || 1;
    return Math.min(Math.max(1, parsed), daysInMonth);
}

export function getBillPaymentTx(billId, yearMonth) {
    return state.transactions.find(
        tx => tx.billId === billId && tx.billMonth === yearMonth
    ) || null;
}

function countRecords(data) {
    return (data.transactions?.length || 0)
        + (data.bills?.length || 0)
        + (data.plans?.length || 0)
        + (data.shopping?.length || 0)
        + (data.notes?.length || 0);
}

function getBackupStorageKey(uid) {
    return `personal_planer_backups_${uid}`;
}

function sortCollectionItems(colName, items) {
    if (colName === 'bills') {
        items.sort((a, b) => (Number(a.dueDay) || 0) - (Number(b.dueDay) || 0) || Number(a.id) - Number(b.id));
    } else if (colName === 'notes') {
        items.sort((a, b) => (Number(a.z) || 0) - (Number(b.z) || 0) || Number(a.id) - Number(b.id));
    } else {
        items.sort((a, b) => Number(b.id) - Number(a.id));
    }
    return items;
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
    const notes = Array.isArray(rawData.notes)
        ? rawData.notes.filter(n => n && typeof n === 'object').map(n => ({ ...n }))
        : [];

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
                    if (!Number.isFinite(migratedId)) migratedId = generateId();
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
        categories: Array.isArray(rawData.categories) && rawData.categories.length
            ? rawData.categories
            : base.categories,
        initialBalances: {
            ...base.initialBalances,
            ...(rawData.initialBalances || {})
        },
        transactions: sortCollectionItems('transactions', transactions),
        bills: sortCollectionItems('bills', bills),
        plans: sortCollectionItems('plans', plans),
        shopping: sortCollectionItems('shopping', shopping),
        notes: sortCollectionItems('notes', notes),
        lastModified: Number(rawData.lastModified) || 0
    };
}

function emitStatus(status, label) {
    if (statusCallback) statusCallback(status, label);
}

function refreshSyncStatus() {
    if (!currentUser) {
        emitStatus('offline', 'Не авторизовано');
        return;
    }
    if (!isCloudSynced) {
        emitStatus(navigator.onLine ? 'loading' : 'offline', navigator.onLine ? 'Завантаження...' : 'Очікування мережі...');
        return;
    }

    const hasPending = activeWrites > 0 || Object.values(pendingBySource).some(Boolean);
    if (!navigator.onLine) {
        emitStatus('offline', hasPending ? 'Офлайн (у черзі)' : 'Офлайн-режим');
    } else if (hasPending) {
        emitStatus('saving', 'Збереження...');
    } else {
        emitStatus('synced', 'Синхронізовано');
    }
}

function scheduleDataChange() {
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
        if (dataChangeCallback) dataChangeCallback();
    }, 25);
}

function scheduleLocalBackup() {
    if (!currentUser || !isCloudSynced) return;
    clearTimeout(backupTimer);
    backupTimer = setTimeout(() => {
        saveLocalBackupSnapshot(state);
    }, 800);
}

function saveLocalBackupSnapshot(data) {
    if (!currentUser) return;
    const recordsCount = countRecords(data);
    if (recordsCount === 0 && !data.initialBalances?.card && !data.initialBalances?.cash && !data.initialBalances?.savings) {
        return;
    }

    const key = getBackupStorageKey(currentUser.uid);
    const existing = getLocalBackups();
    const cleanCopy = {
        categories: data.categories,
        initialBalances: data.initialBalances,
        transactions: data.transactions,
        bills: data.bills,
        plans: data.plans,
        shopping: data.shopping,
        notes: data.notes
    };
    const serialized = JSON.stringify(cleanCopy);

    if (existing.length > 0 && JSON.stringify(existing[0].data) === serialized) {
        return;
    }

    const snapshot = {
        savedAt: Date.now(),
        recordsCount,
        data: structuredClone(cleanCopy)
    };

    const nextList = [snapshot, ...existing].slice(0, MAX_LOCAL_BACKUPS);
    try {
        localStorage.setItem(key, JSON.stringify(nextList));
    } catch {
        try {
            localStorage.setItem(key, JSON.stringify(nextList.slice(0, 2)));
        } catch (innerErr) {
            console.warn('Не вдалося зберегти локальний бекап:', innerErr);
        }
    }
}

async function commitOperationsInBatches(operations) {
    for (let i = 0; i < operations.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        const chunk = operations.slice(i, i + BATCH_LIMIT);
        chunk.forEach(op => {
            if (op.type === 'set') {
                batch.set(op.ref, op.data, op.options || {});
            } else if (op.type === 'delete') {
                batch.delete(op.ref);
            }
        });
        await batch.commit();
    }
}

async function migrateLegacyUserDoc(uid, legacyData) {
    const normalized = normalizeStateData(legacyData);
    const ops = [];

    SUBCOLLECTIONS.forEach(colName => {
        normalized[colName].forEach(item => {
            const itemId = item.id ?? generateId();
            const cleanItem = { ...item, id: itemId };
            ops.push({
                type: 'set',
                ref: doc(db, 'users', uid, colName, String(itemId)),
                data: cleanItem
            });
        });
    });

    ops.push({
        type: 'set',
        ref: doc(db, 'users', uid),
        data: {
            categories: normalized.categories,
            initialBalances: normalized.initialBalances,
            migratedToSubcollections: true,
            migratedAt: Date.now(),
            lastModified: Date.now()
        },
        options: { merge: true }
    });

    await commitOperationsInBatches(ops);
}

async function replaceAllSubcollections(normalized) {
    if (!currentUser || !isCloudSynced) return false;
    const uid = currentUser.uid;
    activeWrites++;
    refreshSyncStatus();

    try {
        const ops = [];

        for (const colName of SUBCOLLECTIONS) {
            const existingSnap = await getDocs(collection(db, 'users', uid, colName));
            const nextIds = new Set(normalized[colName].map(item => String(item.id)));

            existingSnap.docs.forEach(d => {
                if (!nextIds.has(d.id)) {
                    ops.push({ type: 'delete', ref: d.ref });
                }
            });

            normalized[colName].forEach(item => {
                const itemId = item.id ?? generateId();
                ops.push({
                    type: 'set',
                    ref: doc(db, 'users', uid, colName, String(itemId)),
                    data: { ...item, id: itemId }
                });
            });
        }

        ops.push({
            type: 'set',
            ref: doc(db, 'users', uid),
            data: {
                categories: normalized.categories,
                initialBalances: normalized.initialBalances,
                migratedToSubcollections: true,
                lastModified: Date.now()
            },
            options: { merge: true }
        });

        await commitOperationsInBatches(ops);
        Object.assign(state, normalized);
        scheduleLocalBackup();
        return true;
    } catch (err) {
        console.error('Помилка відновлення бази:', err);
        emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка відновлення');
        return false;
    } finally {
        activeWrites = Math.max(0, activeWrites - 1);
        refreshSyncStatus();
    }
}

export async function upsertRecord(colName, record) {
    if (!currentUser || !isCloudSynced) return { ok: false, reason: 'not_synced' };
    if (!SUBCOLLECTIONS.includes(colName)) return { ok: false, reason: 'invalid_collection' };

    const item = { ...record, id: record.id ?? generateId() };
    const idx = state[colName].findIndex(el => el.id === item.id);
    if (idx >= 0) {
        state[colName][idx] = item;
    } else {
        state[colName].unshift(item);
    }
    sortCollectionItems(colName, state[colName]);
    scheduleLocalBackup();

    activeWrites++;
    refreshSyncStatus();

    try {
        await setDoc(doc(db, 'users', currentUser.uid, colName, String(item.id)), item);
        return { ok: true };
    } catch (err) {
        console.error(`Помилка збереження у ${colName}:`, err);
        emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка запису');
        return { ok: false, reason: err.code || 'write_error' };
    } finally {
        activeWrites = Math.max(0, activeWrites - 1);
        refreshSyncStatus();
    }
}

export async function saveManyRecords(colName, items) {
    if (!currentUser || !isCloudSynced) return { ok: false, reason: 'not_synced' };
    if (!SUBCOLLECTIONS.includes(colName) || !Array.isArray(items) || !items.length) {
        return { ok: false, reason: 'invalid_args' };
    }

    const ops = items.map(record => {
        const item = { ...record, id: record.id ?? generateId() };
        const idx = state[colName].findIndex(el => el.id === item.id);
        if (idx >= 0) state[colName][idx] = item;
        else state[colName].unshift(item);
        return {
            type: 'set',
            ref: doc(db, 'users', currentUser.uid, colName, String(item.id)),
            data: item
        };
    });

    sortCollectionItems(colName, state[colName]);
    scheduleLocalBackup();

    activeWrites++;
    refreshSyncStatus();

    try {
        await commitOperationsInBatches(ops);
        return { ok: true };
    } catch (err) {
        console.error(`Помилка масового збереження у ${colName}:`, err);
        emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка запису');
        return { ok: false, reason: err.code || 'write_error' };
    } finally {
        activeWrites = Math.max(0, activeWrites - 1);
        refreshSyncStatus();
    }
}

export async function deleteRecord(colName, id) {
    if (!currentUser || !isCloudSynced) return { ok: false, reason: 'not_synced' };
    if (!SUBCOLLECTIONS.includes(colName)) return { ok: false, reason: 'invalid_collection' };

    state[colName] = state[colName].filter(el => el.id !== id);
    scheduleLocalBackup();

    activeWrites++;
    refreshSyncStatus();

    try {
        await deleteDoc(doc(db, 'users', currentUser.uid, colName, String(id)));
        return { ok: true };
    } catch (err) {
        console.error(`Помилка видалення з ${colName}:`, err);
        emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка видалення');
        return { ok: false, reason: err.code || 'delete_error' };
    } finally {
        activeWrites = Math.max(0, activeWrites - 1);
        refreshSyncStatus();
    }
}

export async function saveSettings() {
    if (!currentUser || !isCloudSynced) return { ok: false, reason: 'not_synced' };

    state.lastModified = Date.now();
    scheduleLocalBackup();

    activeWrites++;
    refreshSyncStatus();

    try {
        await setDoc(
            doc(db, 'users', currentUser.uid),
            {
                categories: state.categories,
                initialBalances: state.initialBalances,
                migratedToSubcollections: true,
                lastModified: state.lastModified
            },
            { merge: true }
        );
        return { ok: true };
    } catch (err) {
        console.error('Помилка збереження налаштувань:', err);
        emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка запису');
        return { ok: false, reason: err.code || 'write_error' };
    } finally {
        activeWrites = Math.max(0, activeWrites - 1);
        refreshSyncStatus();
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
    const normalized = normalizeStateData(target.data);
    return replaceAllSubcollections(normalized);
}

export function exportStateJSON() {
    return JSON.stringify({
        exportedAt: new Date().toISOString(),
        appVersion: '3.1',
        data: {
            categories: state.categories,
            initialBalances: state.initialBalances,
            transactions: state.transactions,
            bills: state.bills,
            plans: state.plans,
            shopping: state.shopping,
            notes: state.notes
        }
    }, null, 2);
}

export async function importStateJSON(jsonString) {
    const parsed = JSON.parse(jsonString);
    const rawData = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;

    if (!rawData || typeof rawData !== 'object' || !Array.isArray(rawData.transactions)) {
        throw new Error('Некоректний формат файлу резервної копії.');
    }

    const normalized = normalizeStateData(rawData);
    const ok = await replaceAllSubcollections(normalized);
    if (!ok) throw new Error('Не вдалося записати імпортовані дані в хмару.');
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
    return signOut(auth);
}

function clearListeners() {
    unsubscribers.forEach(unsub => unsub());
    unsubscribers = [];
    Object.keys(pendingBySource).forEach(k => { pendingBySource[k] = false; });
}

export function initCloudSync(onAuthChange, onDataChange, onStatusChange) {
    statusCallback = onStatusChange || null;
    dataChangeCallback = onDataChange || null;

    window.addEventListener('online', refreshSyncStatus);
    window.addEventListener('offline', refreshSyncStatus);

    onAuthStateChanged(auth, (user) => {
        currentUser = user;
        isCloudSynced = false;
        migrationInProgress = false;
        clearListeners();

        if (!user) {
            Object.assign(state, structuredClone(defaultState));
            refreshSyncStatus();
            onAuthChange(null);
            return;
        }

        emitStatus('loading', 'Завантаження...');
        onAuthChange(user);

        const readyFlags = {
            root: false,
            transactions: false,
            bills: false,
            plans: false,
            shopping: false,
            notes: false
        };

        const checkAllReady = () => {
            if (!isCloudSynced && Object.values(readyFlags).every(Boolean)) {
                isCloudSynced = true;
                scheduleLocalBackup();
                scheduleDataChange();
            }
            refreshSyncStatus();
        };

        const handleSnapError = (source, err) => {
            console.error(`Помилка читання ${source}:`, err);
            emitStatus('error', err.code === 'permission-denied' ? 'Онови Firestore Rules' : 'Помилка синхронізації');
        };

        const userDocRef = doc(db, 'users', user.uid);
        unsubscribers.push(
            onSnapshot(
                userDocRef,
                { includeMetadataChanges: true },
                async (docSnap) => {
                    const { fromCache, hasPendingWrites } = docSnap.metadata;
                    pendingBySource.root = hasPendingWrites;

                    if (docSnap.exists()) {
                        const data = docSnap.data();

                        if (!data.migratedToSubcollections) {
                            if (fromCache) {
                                emitStatus('offline', 'Очікування мережі для міграції...');
                                return;
                            }
                            if (!migrationInProgress) {
                                migrationInProgress = true;
                                emitStatus('saving', 'Оновлення структури бази...');
                                try {
                                    await migrateLegacyUserDoc(user.uid, data);
                                } catch (err) {
                                    migrationInProgress = false;
                                    handleSnapError('міграції', err);
                                }
                            }
                            return;
                        }

                        state.categories = Array.isArray(data.categories) && data.categories.length
                            ? data.categories
                            : structuredClone(defaultState.categories);
                        state.initialBalances = {
                            ...defaultState.initialBalances,
                            ...(data.initialBalances || {})
                        };
                        state.lastModified = Number(data.lastModified) || 0;
                        readyFlags.root = true;
                        checkAllReady();
                        if (isCloudSynced) {
                            scheduleLocalBackup();
                            scheduleDataChange();
                        }
                    } else if (!fromCache) {
                        state.categories = structuredClone(defaultState.categories);
                        state.initialBalances = structuredClone(defaultState.initialBalances);
                        readyFlags.root = true;
                        checkAllReady();
                    } else {
                        emitStatus('offline', 'Очікування мережі...');
                    }
                },
                (err) => handleSnapError('профілю', err)
            )
        );

        SUBCOLLECTIONS.forEach(colName => {
            const colRef = collection(db, 'users', user.uid, colName);
            unsubscribers.push(
                onSnapshot(
                    colRef,
                    { includeMetadataChanges: true },
                    (querySnap) => {
                        pendingBySource[colName] = querySnap.metadata.hasPendingWrites;

                        const items = querySnap.docs.map(d => {
                            const data = d.data();
                            const rawId = data.id ?? d.id;
                            const numId = Number(rawId);
                            return { ...data, id: Number.isFinite(numId) ? numId : rawId };
                        });

                        state[colName] = sortCollectionItems(colName, items);
                        readyFlags[colName] = true;
                        checkAllReady();

                        if (isCloudSynced) {
                            scheduleLocalBackup();
                            scheduleDataChange();
                        }
                    },
                    (err) => handleSnapError(colName, err)
                )
            );
        });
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

    return {
        card: roundMoney(card),
        cash: roundMoney(cash),
        savings: roundMoney(savings),
        netProfit: roundMoney(monthIncome - monthExpense)
    };
}